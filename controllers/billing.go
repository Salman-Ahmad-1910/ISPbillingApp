package controllers

import (
	"math"
	"sort"
	"strings"
	"time"

	"awesomeProject/config"
	"awesomeProject/models"
	"awesomeProject/utils"

	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

type PaymentRequest struct {
	InvoiceID   uuid.UUID  `json:"invoiceId" binding:"required"`
	Amount      float64    `json:"amount" binding:"required"`
	Method      string     `json:"method" binding:"required"`
	CollectorID *uuid.UUID `json:"collectorId"`
}

// ProcessPayment handles the transactional logic of Invoice -> Ledger -> Subscriber Balance
func ProcessPayment(c *gin.Context) {
	var req PaymentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.ErrorResponse(c, 400, "Invalid input", err.Error())
		return
	}

	companyID := c.MustGet("companyID").(uuid.UUID)

	// Fetch Invoice
	var invoice models.Invoice
	if err := config.DB.Scopes(models.TenantScope(companyID)).First(&invoice, "id = ?", req.InvoiceID).Error; err != nil {
		utils.ErrorResponse(c, 404, "Invoice not found", nil)
		return
	}

	// TX block
	tx := config.DB.Begin()
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	// 1. Create Payment Record
	payment := models.Payment{
		TenantModel:    models.TenantModel{CompanyID: companyID},
		InvoiceID:      &invoice.ID,
		SubscriberID:   &invoice.SubscriberID,
		SubscriberName: invoice.SubscriberName,
		Amount:         req.Amount,
		PaymentDate:    utils.PKNow().Format(time.RFC3339), // OLD: time.Now() (UTC)
		Method:         req.Method,
		CollectorID:    req.CollectorID,
	}

	if err := tx.Create(&payment).Error; err != nil {
		tx.Rollback()
		utils.ErrorResponse(c, 500, "Failed to record payment", err.Error())
		return
	}

	// 2. Update Invoice Status
	invoice.Status = "paid" // Should handle partial payments here in future
	if err := tx.Save(&invoice).Error; err != nil {
		tx.Rollback()
		utils.ErrorResponse(c, 500, "Failed to update invoice", err.Error())
		return
	}

	// 3. Create Ledger Entry (Credit)
	ledger := models.LedgerEntry{
		TenantModel:  models.TenantModel{CompanyID: companyID},
		Date:         utils.PKNow().Format(time.RFC3339), // OLD: time.Now() (UTC)
		Description:  "Payment for Invoice: " + invoice.BillingPeriod,
		Credit:       req.Amount,
		AccountType:  "customer",
		SubscriberID: &invoice.SubscriberID,
	}

	if err := tx.Create(&ledger).Error; err != nil {
		tx.Rollback()
		utils.ErrorResponse(c, 500, "Failed to create ledger entry", err.Error())
		return
	}

	// 4. Update Subscriber Balance
	if err := tx.Model(&models.Subscriber{}).Where("id = ?", invoice.SubscriberID).UpdateColumn("balance", gorm.Expr("balance - ?", req.Amount)).Error; err != nil {
		tx.Rollback()
		utils.ErrorResponse(c, 500, "Failed to update subscriber balance", err.Error())
		return
	}

	tx.Commit()

	utils.CreatedResponse(c, "Payment processed successfully", payment)
}

// GetPayments lists all payments with relations
func GetPayments(c *gin.Context) {
	companyID, _ := c.Get("companyID")

	var payments []models.Payment
	if err := config.DB.Scopes(models.TenantScope(companyID.(uuid.UUID))).Find(&payments).Error; err != nil {
		utils.ErrorResponse(c, 500, "Failed to fetch payments", err.Error())
		return
	}

	// Populate subscriber names from connections (payments use connection IDs)
	for i := range payments {
		if payments[i].SubscriberID != nil {
			var conn models.Connection
			if err := config.DB.Where("id = ?", *payments[i].SubscriberID).First(&conn).Error; err == nil {
				payments[i].SubscriberName = conn.Name
				payments[i].Address = conn.Address
				if conn.SublocalityID != "" {
					var area models.Area
					if err := config.DB.Where("id = ?", conn.SublocalityID).First(&area).Error; err == nil {
						if area.SubLocality != "" {
							payments[i].AreaName = area.SubLocality
						} else {
							payments[i].AreaName = area.Locality
						}
					}
				}
			} else {
				// Fallback: try the subscribers table
				var subscriber models.Subscriber
				if err := config.DB.Where("id = ?", *payments[i].SubscriberID).First(&subscriber).Error; err == nil {
					payments[i].SubscriberName = subscriber.Name
				} else {
					payments[i].SubscriberName = "Unknown Subscriber"
				}
			}
		} else {
			payments[i].SubscriberName = "Unknown Subscriber"
		}

		// Populate the collector name (recovery officer / user)
		if payments[i].CollectorID != nil {
			var user models.User
			if err := config.DB.Where("id = ?", *payments[i].CollectorID).First(&user).Error; err == nil {
				payments[i].CollectedByName = user.Name
			} else {
				var officer models.RecoveryOfficer
				if err := config.DB.Where("id = ?", *payments[i].CollectorID).First(&officer).Error; err == nil {
					payments[i].CollectedByName = officer.Name
				}
			}
		}
	}

	utils.SuccessResponse(c, "Payments retrieved", payments)
}

// validatePaymentTransactionID enforces that non-cash payments carry a unique
// transaction reference within a company. Cash payments never need one.
// excludeID is set when updating so the payment's own row does not count as a
// duplicate. Returns a user-facing error message, or "" when valid.
func validatePaymentTransactionID(companyID uuid.UUID, method, transactionID string, excludeID *uuid.UUID) string {
	if strings.EqualFold(strings.TrimSpace(method), "cash") {
		return ""
	}
	if strings.TrimSpace(transactionID) == "" {
		return "Transaction ID is required for non-cash payments"
	}
	var count int64
	query := config.DB.Model(&models.Payment{}).
		Where("company_id = ? AND transaction_id = ?", companyID, strings.TrimSpace(transactionID))
	if excludeID != nil {
		query = query.Where("id <> ?", *excludeID)
	}
	if err := query.Count(&count).Error; err == nil && count > 0 {
		return "Transaction ID is already used by another payment"
	}
	return ""
}

// CreatePayment handles creating a new payment
func CreatePayment(c *gin.Context) {
	var payment models.Payment
	// OLD: read the body once; it is now read twice (payment + collectedAt).
	// if err := c.ShouldBindJSON(&payment); err != nil {
	if err := c.ShouldBindBodyWith(&payment, binding.JSON); err != nil {
		utils.ErrorResponse(c, 400, "Invalid input", err.Error())
		return
	}
	var dateExtras paymentDateExtras
	_ = c.ShouldBindBodyWith(&dateExtras, binding.JSON) // optional field

	companyID, _ := c.Get("companyID")
	payment.CompanyID = companyID.(uuid.UUID)

	// Payment date comes from the server's Pakistan (GMT+5) clock so a device
	// with a wrong clock can't save it on the wrong day. Admin/owner may still
	// choose an older date. See resolvePaymentDate in server_time.go.
	// OLD: the paymentDate sent by the device was saved as-is.
	payment.PaymentDate = resolvePaymentDate(c, payment.CompanyID, payment.PaymentDate, dateExtras)

	payment.Method = strings.TrimSpace(payment.Method)
	payment.TransactionID = strings.TrimSpace(payment.TransactionID)
	if msg := validatePaymentTransactionID(payment.CompanyID, payment.Method, payment.TransactionID, nil); msg != "" {
		utils.ErrorResponse(c, 400, msg, msg)
		return
	}

	// Get subscriber name from connections (payments use connection IDs)
	if payment.SubscriberID != nil {
		var conn models.Connection
		if err := config.DB.Where("id = ?", *payment.SubscriberID).First(&conn).Error; err == nil {
			payment.SubscriberName = conn.Name
		} else {
			var subscriber models.Subscriber
			if err := config.DB.Where("id = ?", *payment.SubscriberID).First(&subscriber).Error; err == nil {
				payment.SubscriberName = subscriber.Name
			}
		}
	}

	if err := config.DB.Create(&payment).Error; err != nil {
		utils.ErrorResponse(c, 500, "Failed to create payment", err.Error())
		return
	}

	// Decrement the subscriber's stored remaining balance so the
	// Paid/Pending/Overdue cards and pages stay in sync. A payment above the
	// remaining balance rolls over into advance (negative remaining).
	if payment.SubscriberID != nil {
		adjustConnectionBalance(*payment.SubscriberID, -payment.Amount)
	}

	// Allocate the payment against the connection's unpaid invoices
	// (oldest billing period first) so the Unpaid Collections report stays in sync.
	if payment.SubscriberID != nil {
		var unpaidInvoices []models.Invoice
		config.DB.Where("subscriber_id = ? AND status <> ? AND remaining_amount > 0", *payment.SubscriberID, "paid").
			Find(&unpaidInvoices)

		sort.SliceStable(unpaidInvoices, func(i, j int) bool {
			return invoicePeriodKey(unpaidInvoices[i]) < invoicePeriodKey(unpaidInvoices[j])
		})

		remainingToAllocate := payment.Amount
		for i := range unpaidInvoices {
			if remainingToAllocate <= 0 {
				break
			}
			inv := &unpaidInvoices[i]
			if inv.RemainingAmount <= 0 {
				continue
			}
			pay := math.Min(inv.RemainingAmount, remainingToAllocate)
			inv.PaidAmount += pay
			inv.RemainingAmount -= pay
			remainingToAllocate -= pay
			if inv.RemainingAmount <= 0 {
				inv.RemainingAmount = 0
				inv.Status = "paid"
			}
			config.DB.Model(&models.Invoice{}).
				Where("id = ?", inv.ID).
				UpdateColumns(map[string]interface{}{
					"paid_amount":      inv.PaidAmount,
					"remaining_amount": inv.RemainingAmount,
					"status":           inv.Status,
				})
		}
	}

	utils.CreatedResponse(c, "Payment created successfully", payment)
}

// invoicePeriodKey returns a sortable key for an invoice's billing period
// (e.g. "2025-04") so invoices are allocated oldest-first.
func invoicePeriodKey(inv models.Invoice) string {
	if t, err := time.Parse("January 2006", inv.BillingPeriod); err == nil {
		return t.Format("2006-01")
	}
	return inv.DueDate
}

// UpdatePayment handles updating a payment
func UpdatePayment(c *gin.Context) {
	id := c.Param("id")

	var payment models.Payment
	if err := config.DB.Where("id = ?", id).First(&payment).Error; err != nil {
		utils.ErrorResponse(c, 404, "Payment not found", err.Error())
		return
	}

	oldAmount := payment.Amount

	// Keep the record's tenant ownership even if the request omits it.
	companyID := payment.CompanyID

	if err := c.ShouldBindJSON(&payment); err != nil {
		utils.ErrorResponse(c, 400, "Invalid input", err.Error())
		return
	}

	payment.ID = uuid.MustParse(id)
	payment.CompanyID = companyID
	payment.Method = strings.TrimSpace(payment.Method)
	payment.TransactionID = strings.TrimSpace(payment.TransactionID)
	if msg := validatePaymentTransactionID(payment.CompanyID, payment.Method, payment.TransactionID, &payment.ID); msg != "" {
		utils.ErrorResponse(c, 400, msg, msg)
		return
	}

	// Get subscriber name if subscriber ID changed
	if payment.SubscriberID != nil {
		var subscriber models.Subscriber
		if err := config.DB.Where("id = ?", *payment.SubscriberID).First(&subscriber).Error; err == nil {
			payment.SubscriberName = subscriber.Name
		}
	}

	if err := config.DB.Save(&payment).Error; err != nil {
		utils.ErrorResponse(c, 500, "Failed to update payment", err.Error())
		return
	}

	if payment.SubscriberID != nil {
		adjustConnectionBalance(*payment.SubscriberID, oldAmount-payment.Amount)
	}

	utils.SuccessResponse(c, "Payment updated successfully", payment)
}

// GetInvoices lists all invoices with relations
func GetInvoices(c *gin.Context) {
	companyID, _ := c.Get("companyID")

	var invoices []models.Invoice
	if err := config.DB.Scopes(models.TenantScope(companyID.(uuid.UUID))).Find(&invoices).Error; err != nil {
		utils.ErrorResponse(c, 500, "Failed to fetch invoices", err.Error())
		return
	}

	utils.SuccessResponse(c, "Invoices retrieved", invoices)
}

// CreateInvoice handles creating a new invoice
func CreateInvoice(c *gin.Context) {
	var invoice models.Invoice
	if err := c.ShouldBindJSON(&invoice); err != nil {
		utils.ErrorResponse(c, 400, "Invalid input", err.Error())
		return
	}

	companyID, _ := c.Get("companyID")
	invoice.CompanyID = companyID.(uuid.UUID)

	if err := config.DB.Create(&invoice).Error; err != nil {
		utils.ErrorResponse(c, 500, "Failed to create invoice", err.Error())
		return
	}

	utils.CreatedResponse(c, "Invoice created successfully", invoice)
}

// DeletePayment handles deleting a payment
func DeletePayment(c *gin.Context) {
	id := c.Param("id")
	companyID, _ := c.Get("companyID")

	var payment models.Payment
	config.DB.Where("id = ?", id).First(&payment)

	if err := config.DB.Where("id = ? AND company_id = ?", id, companyID).Delete(&models.Payment{}).Error; err != nil {
		utils.ErrorResponse(c, 500, "Failed to delete payment", err.Error())
		return
	}

	if payment.SubscriberID != nil {
		adjustConnectionBalance(*payment.SubscriberID, payment.Amount)
	}

	utils.SuccessResponse(c, "Payment deleted successfully", nil)
}

// adjustConnectionBalance applies a delta to a connection's stored
// remaining_amount (e.g. -amount when a payment is received, +amount when a
// payment is deleted) and refreshes payment_status / last_payment_date so the
// Paid/Pending/Overdue dashboard cards and pages stay in sync.
func adjustConnectionBalance(subscriberID uuid.UUID, delta float64) {
	var conn models.Connection
	if err := config.DB.Where("id = ?", subscriberID).First(&conn).Error; err != nil {
		return
	}

	newRemaining := conn.RemainingAmount + delta

	paymentStatus := ""
	if newRemaining > 0 {
		paymentStatus = "pending"
	} else if newRemaining < 0 {
		paymentStatus = "advance"
	}

	var lastPay string
	config.DB.Raw(
		"SELECT COALESCE(MAX(payment_date), '') FROM payments WHERE subscriber_id = ?",
		subscriberID,
	).Scan(&lastPay)

	updates := map[string]interface{}{
		"remaining_amount": newRemaining,
		"payment_status":   paymentStatus,
	}
	if lastPay != "" {
		updates["last_payment_date"] = lastPay
	}

	config.DB.Model(&models.Connection{}).
		Where("id = ?", subscriberID).
		UpdateColumns(updates)
}
