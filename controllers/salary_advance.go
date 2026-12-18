package controllers

import (
	"errors"
	"fmt"
	"math"
	"strings"

	"awesomeProject/config"
	"awesomeProject/models"
	"awesomeProject/utils"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Salary payment with automatic advance deduction.
//
//	GET  /hr/salary-advances?staffId=<id>  open advances the next salary will deduct
//	POST /hr/salary-pay                    pay a salary and deduct every open advance
//	GET  /hr/salary-slip/:id               a paid salary with the advances it deducted
//
// An "open" advance is an Advance (category "advance", not "loan") record of the
// staff member that no salary has settled yet (salary_payment_id IS NULL). Every
// open advance is deducted in full, with no limit, so net pay can go below zero.
// Advance money the staff already returned by hand ("return" records) is
// subtracted first, so only what is still owed is deducted.
//
// Paying the salary, in one transaction:
//   - saves the SalaryPayment with AdvanceDeduction and the server-computed NetPay;
//   - writes one "return" advance record for the deducted amount
//     (transaction type "salary_deduction"), so the Advance page balance drops;
//   - links every settled advance record to the salary (salary_payment_id), so
//     the next salary does not deduct it again and the slip can list it.

type salaryAdvanceSummary struct {
	// Advances are the advance amounts the staff took (direction "issue").
	Advances []models.AdvanceLoan `json:"advances"`
	// Returns are advance amounts the staff already paid back by hand.
	Returns       []models.AdvanceLoan `json:"returns"`
	TotalAdvance  float64              `json:"totalAdvance"`
	TotalReturned float64              `json:"totalReturned"`
	// Deduction is what the salary takes: TotalAdvance - TotalReturned, never below 0.
	Deduction float64 `json:"deduction"`
}

type paySalaryRequest struct {
	StaffID        string  `json:"staffId"`
	Month          string  `json:"month"`
	Year           int     `json:"year"`
	OtherAllowance float64 `json:"otherAllowance"`
	Deduction      float64 `json:"deduction"`
}

type salarySlipResponse struct {
	Payment models.SalaryPayment `json:"payment"`
	salaryAdvanceSummary
}

func roundMoney(v float64) float64 { return math.Round(v*100) / 100 }

func isAdvanceCategory(category string) bool {
	c := strings.ToLower(strings.TrimSpace(category))
	return c == "" || c == "advance"
}

func isAdvanceReturn(direction string) bool {
	return strings.EqualFold(strings.TrimSpace(direction), "return")
}

// summarizeAdvances splits advance records into money taken and money returned.
// The salary's own "salary_deduction" row is left out: it is the deduction
// itself, not part of what was owed.
func summarizeAdvances(rows []models.AdvanceLoan) salaryAdvanceSummary {
	s := salaryAdvanceSummary{Advances: []models.AdvanceLoan{}, Returns: []models.AdvanceLoan{}}
	for _, r := range rows {
		if !isAdvanceCategory(r.Category) || r.TransactionType == models.AdvanceTransactionSalaryDeduction {
			continue
		}
		if isAdvanceReturn(r.Direction) {
			s.Returns = append(s.Returns, r)
			s.TotalReturned += r.Amount
		} else {
			s.Advances = append(s.Advances, r)
			s.TotalAdvance += r.Amount
		}
	}
	s.TotalAdvance = roundMoney(s.TotalAdvance)
	s.TotalReturned = roundMoney(s.TotalReturned)
	s.Deduction = roundMoney(s.TotalAdvance - s.TotalReturned)
	if s.Deduction < 0 {
		s.Deduction = 0
	}
	return s
}

// openAdvances loads the staff member's advance records no salary has settled.
func openAdvances(db *gorm.DB, companyID, staffID uuid.UUID) ([]models.AdvanceLoan, error) {
	var rows []models.AdvanceLoan
	err := db.Scopes(models.TenantScope(companyID)).
		Where("staff_id = ? AND salary_payment_id IS NULL", staffID).
		Where("(category = ? OR category = '' OR category IS NULL)", "advance").
		Order("date ASC, created_at ASC").
		Find(&rows).Error
	return rows, err
}

// GetSalaryAdvances - GET /hr/salary-advances?staffId=<id>
func GetSalaryAdvances(c *gin.Context) {
	companyID, ok := posCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, 400, "Company ID is required", nil)
		return
	}
	staffID, err := uuid.Parse(c.Query("staffId"))
	if err != nil {
		utils.ErrorResponse(c, 400, "Invalid staff id", nil)
		return
	}

	rows, err := openAdvances(config.DB, companyID, staffID)
	if err != nil {
		utils.ErrorResponse(c, 500, "Failed to load advances", err.Error())
		return
	}
	utils.SuccessResponse(c, "Open advances retrieved", summarizeAdvances(rows))
}

// PaySalary - POST /hr/salary-pay
func PaySalary(c *gin.Context) {
	companyID, ok := posCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, 400, "Company ID is required", nil)
		return
	}

	var req paySalaryRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.ErrorResponse(c, 400, "Invalid salary data", err.Error())
		return
	}
	staffID, err := uuid.Parse(req.StaffID)
	if err != nil {
		utils.ErrorResponse(c, 400, "Invalid staff id", nil)
		return
	}
	req.Month = strings.TrimSpace(req.Month)
	if req.Month == "" || req.Year <= 0 {
		utils.ErrorResponse(c, 400, "Month and year are required", nil)
		return
	}
	if req.OtherAllowance < 0 || req.Deduction < 0 {
		utils.ErrorResponse(c, 400, "Allowance and deduction cannot be negative", nil)
		return
	}

	var payment models.SalaryPayment
	var summary salaryAdvanceSummary

	err = config.DB.Transaction(func(tx *gorm.DB) error {
		var staff models.Staff
		if err := tx.Scopes(models.TenantScope(companyID)).
			Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ?", staffID).
			First(&staff).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return &errReturnInput{msg: "Staff member not found"}
			}
			return err
		}

		var existing int64
		if err := tx.Model(&models.SalaryPayment{}).Scopes(models.TenantScope(companyID)).
			Where("staff_id = ? AND month = ? AND year = ?", staffID, req.Month, req.Year).
			Count(&existing).Error; err != nil {
			return err
		}
		if existing > 0 {
			return &errReturnInput{msg: fmt.Sprintf("%s's salary for %s %d is already paid", staff.Name, req.Month, req.Year)}
		}

		rows, err := openAdvances(tx.Clauses(clause.Locking{Strength: "UPDATE"}), companyID, staffID)
		if err != nil {
			return err
		}
		summary = summarizeAdvances(rows)

		base := staff.BasicPay
		if base == 0 {
			base = staff.Salary
		}
		paymentMode := staff.PaymentMode
		if paymentMode == "" {
			paymentMode = "cash"
		}
		payment = models.SalaryPayment{
			StaffID:          staffID,
			StaffName:        staff.Name,
			Month:            req.Month,
			Year:             req.Year,
			Salary:           staff.Salary,
			BasicPay:         staff.BasicPay,
			LeaveAllow:       staff.LeaveAllow,
			OtherAllowance:   roundMoney(req.OtherAllowance),
			Deduction:        roundMoney(req.Deduction),
			AdvanceDeduction: summary.Deduction,
			NetPay:           roundMoney(base + staff.LeaveAllow + req.OtherAllowance - req.Deduction - summary.Deduction),
			PaymentMode:      paymentMode,
			PaidAt:           utils.PKToday(),
		}
		payment.CompanyID = companyID
		if err := tx.Create(&payment).Error; err != nil {
			return err
		}

		// Nothing owed (no advances, or the staff returned more than they took):
		// leave the records open so any extra returned money still counts later.
		if len(summary.Advances) == 0 || summary.TotalReturned > summary.TotalAdvance {
			summary = salaryAdvanceSummary{Advances: []models.AdvanceLoan{}, Returns: []models.AdvanceLoan{}}
			payment.AdvanceDeduction = 0
			return nil
		}

		ids := make([]uuid.UUID, 0, len(summary.Advances)+len(summary.Returns))
		issueIDs := make([]uuid.UUID, 0, len(summary.Advances))
		for _, r := range summary.Advances {
			ids = append(ids, r.ID)
			issueIDs = append(issueIDs, r.ID)
		}
		for _, r := range summary.Returns {
			ids = append(ids, r.ID)
		}

		if summary.Deduction > 0 {
			paymentID := payment.ID
			deductionRow := models.AdvanceLoan{
				StaffID:         staffID,
				StaffName:       staff.Name,
				Category:        "advance",
				Direction:       "return",
				Amount:          summary.Deduction,
				Date:            payment.PaidAt,
				TransactionType: models.AdvanceTransactionSalaryDeduction,
				Description:     fmt.Sprintf("Deducted from %s %d salary", req.Month, req.Year),
				Comments:        fmt.Sprintf("Deducted from %s %d salary", req.Month, req.Year),
				RepaymentStatus: "completed",
				SalaryPaymentID: &paymentID,
			}
			deductionRow.CompanyID = companyID
			if err := tx.Create(&deductionRow).Error; err != nil {
				return err
			}
		}

		if err := tx.Model(&models.AdvanceLoan{}).Scopes(models.TenantScope(companyID)).
			Where("id IN ?", ids).
			UpdateColumn("salary_payment_id", payment.ID).Error; err != nil {
			return err
		}
		if err := tx.Model(&models.AdvanceLoan{}).Scopes(models.TenantScope(companyID)).
			Where("id IN ?", issueIDs).
			UpdateColumn("repayment_status", "completed").Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		var inputErr *errReturnInput
		if errors.As(err, &inputErr) {
			utils.ErrorResponse(c, 400, inputErr.msg, nil)
			return
		}
		utils.ErrorResponse(c, 500, "Failed to pay salary", err.Error())
		return
	}

	utils.CreatedResponse(c, "Salary paid", salarySlipResponse{Payment: payment, salaryAdvanceSummary: summary})
}

// GetSalarySlip - GET /hr/salary-slip/:id
func GetSalarySlip(c *gin.Context) {
	companyID, ok := posCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, 400, "Company ID is required", nil)
		return
	}
	paymentID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		utils.ErrorResponse(c, 400, "Invalid salary id", nil)
		return
	}

	var payment models.SalaryPayment
	if err := config.DB.Scopes(models.TenantScope(companyID)).
		Where("id = ?", paymentID).First(&payment).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			utils.ErrorResponse(c, 404, "Salary payment not found", nil)
			return
		}
		utils.ErrorResponse(c, 500, "Failed to load salary payment", err.Error())
		return
	}

	var rows []models.AdvanceLoan
	if err := config.DB.Scopes(models.TenantScope(companyID)).
		Where("salary_payment_id = ?", paymentID).
		Order("date ASC, created_at ASC").
		Find(&rows).Error; err != nil {
		utils.ErrorResponse(c, 500, "Failed to load advances", err.Error())
		return
	}

	summary := summarizeAdvances(rows)
	// The slip shows what was actually deducted when the salary was paid.
	summary.Deduction = payment.AdvanceDeduction
	utils.SuccessResponse(c, "Salary slip retrieved", salarySlipResponse{Payment: payment, salaryAdvanceSummary: summary})
}
