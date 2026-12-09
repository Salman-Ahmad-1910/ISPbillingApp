package controllers

import (
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"awesomeProject/config"
	"awesomeProject/models"
	"awesomeProject/utils"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Sales > Fiber Pieces: fiber cable kept by length (meters, up to 2 decimals)
// with a price per meter. Selling records a POS sale (sale_type fiber_piece)
// for a walk-in, subscriber, customer or dealer and takes the meters off the
// piece; the sale can later be returned fully or partly by length.

type fiberPieceRequest struct {
	Name          string  `json:"name"`
	TotalLength   float64 `json:"totalLength"`
	PricePerMeter float64 `json:"pricePerMeter"`
}

type fiberPieceSellRequest struct {
	Length float64 `json:"length"`
	// Who is buying: "" / "walkin", "subscriber", "customer" or "dealer".
	CustomerType string `json:"customerType"`
	CustomerID   string `json:"customerId"`
	CustomerName string `json:"customerName"`
	// Optional; defaults to cash.
	PaymentMethod string `json:"paymentMethod"`
}

type fiberPieceReturnRequest struct {
	Length float64 `json:"length"`
}

// fiberPieceInputError is a user mistake (400), not a server failure.
type fiberPieceInputError struct{ msg string }

func (e *fiberPieceInputError) Error() string { return e.msg }

// lengthEps absorbs float noise when comparing meters (2 decimals).
const lengthEps = 0.0001

func roundLength(v float64) float64 { return math.Round(v*100) / 100 }

// fmtLength prints meters without trailing zeros: 50, 12.5, 7.25.
func fmtLength(v float64) string {
	return strconv.FormatFloat(roundLength(v), 'f', -1, 64)
}

func fiberPieceCompanyID(c *gin.Context) (uuid.UUID, bool) {
	v, ok := c.Get("companyID")
	if !ok {
		return uuid.Nil, false
	}
	id, ok := v.(uuid.UUID)
	return id, ok && id != uuid.Nil
}

func (r *fiberPieceRequest) validate() string {
	r.Name = strings.TrimSpace(r.Name)
	r.TotalLength = roundLength(r.TotalLength)
	switch {
	case r.Name == "":
		return "Fiber name is required"
	case r.TotalLength <= 0:
		return "Length must be greater than 0"
	case r.PricePerMeter < 0:
		return "Price per meter cannot be negative"
	}
	return ""
}

func fiberPieceErrorResponse(c *gin.Context, err error, fallback string) {
	var inputErr *fiberPieceInputError
	if errors.As(err, &inputErr) {
		utils.ErrorResponse(c, http.StatusBadRequest, inputErr.msg, inputErr.msg)
		return
	}
	utils.ErrorResponse(c, http.StatusInternalServerError, fallback, err.Error())
}

// GetFiberPieces lists the company's fiber pieces, newest first.
func GetFiberPieces(c *gin.Context) {
	companyID, ok := fiberPieceCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, http.StatusBadRequest, "Company ID is required", nil)
		return
	}
	pieces := []models.FiberPiece{}
	q := config.DB.Scopes(models.TenantScope(companyID))
	if s := strings.TrimSpace(c.Query("search")); s != "" {
		q = q.Where("LOWER(name) LIKE ?", "%"+strings.ToLower(s)+"%")
	}
	if err := q.Order("created_at DESC").Find(&pieces).Error; err != nil {
		utils.ErrorResponse(c, http.StatusInternalServerError, "Failed to load fiber pieces", err.Error())
		return
	}
	utils.SuccessResponse(c, "Fiber pieces", pieces)
}

// CreateFiberPiece adds a new piece with its full length in stock.
func CreateFiberPiece(c *gin.Context) {
	companyID, ok := fiberPieceCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, http.StatusBadRequest, "Company ID is required", nil)
		return
	}
	var req fiberPieceRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid input", err.Error())
		return
	}
	if msg := req.validate(); msg != "" {
		utils.ErrorResponse(c, http.StatusBadRequest, msg, msg)
		return
	}
	piece := models.FiberPiece{
		Name:            req.Name,
		TotalLength:     req.TotalLength,
		RemainingLength: req.TotalLength,
		PricePerMeter:   roundPOSMoney(req.PricePerMeter),
		CreatedByName:   c.GetString("name"),
	}
	piece.CompanyID = companyID
	if err := config.DB.Create(&piece).Error; err != nil {
		utils.ErrorResponse(c, http.StatusInternalServerError, "Failed to add fiber piece", err.Error())
		return
	}
	utils.CreatedResponse(c, "Fiber piece added", piece)
}

// UpdateFiberPiece edits name, price and total length. Meters already sold
// stay sold: remaining = new total - sold, which may not go below zero.
func UpdateFiberPiece(c *gin.Context) {
	companyID, ok := fiberPieceCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, http.StatusBadRequest, "Company ID is required", nil)
		return
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid fiber piece id", nil)
		return
	}
	var req fiberPieceRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid input", err.Error())
		return
	}
	if msg := req.validate(); msg != "" {
		utils.ErrorResponse(c, http.StatusBadRequest, msg, msg)
		return
	}

	var piece models.FiberPiece
	err = config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Scopes(models.TenantScope(companyID)).
			First(&piece, "id = ?", id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return &fiberPieceInputError{"Fiber piece not found"}
			}
			return err
		}
		sold := roundLength(math.Max(0, piece.TotalLength-piece.RemainingLength))
		if req.TotalLength+lengthEps < sold {
			return &fiberPieceInputError{"Length cannot be less than the " + fmtLength(sold) + " m already sold"}
		}
		piece.Name = req.Name
		piece.PricePerMeter = roundPOSMoney(req.PricePerMeter)
		piece.TotalLength = req.TotalLength
		piece.RemainingLength = roundLength(req.TotalLength - sold)
		return tx.Model(&models.FiberPiece{}).Where("id = ?", piece.ID).Updates(map[string]interface{}{
			"name":             piece.Name,
			"price_per_meter":  piece.PricePerMeter,
			"total_length":     piece.TotalLength,
			"remaining_length": piece.RemainingLength,
		}).Error
	})
	if err != nil {
		fiberPieceErrorResponse(c, err, "Failed to update fiber piece")
		return
	}
	utils.SuccessResponse(c, "Fiber piece updated", piece)
}

// DeleteFiberPiece removes a piece (soft delete). Past sales are kept.
func DeleteFiberPiece(c *gin.Context) {
	companyID, ok := fiberPieceCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, http.StatusBadRequest, "Company ID is required", nil)
		return
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid fiber piece id", nil)
		return
	}
	res := config.DB.Scopes(models.TenantScope(companyID)).Delete(&models.FiberPiece{}, "id = ?", id)
	if res.Error != nil {
		utils.ErrorResponse(c, http.StatusInternalServerError, "Failed to delete fiber piece", res.Error.Error())
		return
	}
	if res.RowsAffected == 0 {
		utils.ErrorResponse(c, http.StatusNotFound, "Fiber piece not found", nil)
		return
	}
	utils.SuccessResponse(c, "Fiber piece deleted", nil)
}

// SellFiberPiece sells some meters to a walk-in, subscriber, customer or
// dealer: it records a POS sale (amount = meters x price per meter) and takes
// the meters off the piece, in one transaction so the length cannot be sold
// twice.
func SellFiberPiece(c *gin.Context) {
	companyID, ok := fiberPieceCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, http.StatusBadRequest, "Company ID is required", nil)
		return
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid fiber piece id", nil)
		return
	}
	var req fiberPieceSellRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid input", err.Error())
		return
	}
	req.Length = roundLength(req.Length)
	if req.Length <= 0 {
		utils.ErrorResponse(c, http.StatusBadRequest, "Length must be greater than 0", nil)
		return
	}

	// Buyer: a subscriber / customer / dealer id, or nobody (walk-in).
	buyerID := uuid.Nil
	buyerName := ""
	switch strings.ToLower(strings.TrimSpace(req.CustomerType)) {
	case "", "walkin", "walk-in":
	case "subscriber", "customer", "dealer":
		parsed, err := uuid.Parse(strings.TrimSpace(req.CustomerID))
		if err != nil {
			utils.ErrorResponse(c, http.StatusBadRequest, "Select the "+strings.ToLower(req.CustomerType)+" to sell to", nil)
			return
		}
		buyerID = parsed
		buyerName = strings.TrimSpace(req.CustomerName)
	default:
		utils.ErrorResponse(c, http.StatusBadRequest, "Unknown customer type", nil)
		return
	}
	method := strings.TrimSpace(req.PaymentMethod)
	if method == "" {
		method = "cash"
	}

	var piece models.FiberPiece
	var sale models.Sale
	err = config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Scopes(models.TenantScope(companyID)).
			First(&piece, "id = ?", id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return &fiberPieceInputError{"Fiber piece not found"}
			}
			return err
		}
		if req.Length > piece.RemainingLength+lengthEps {
			return &fiberPieceInputError{"Only " + fmtLength(piece.RemainingLength) + " m of " + piece.Name + " is left"}
		}
		amount := roundPOSMoney(req.Length * piece.PricePerMeter)
		sale = models.Sale{
			SubscriberID:   buyerID,
			SubscriberName: buyerName, // empty shows as "Walk-in"
			TotalAmount:    amount,
			TaxAmount:      0,
			PaymentMethod:  method,
			Date:           utils.PKNow().Format(time.RFC3339),
			Status:         "completed",
			SaleType:       models.SaleTypeFiberPiece,
			// One line for the whole length (sale lines hold whole quantities;
			// the exact meters live in FiberPieceSale below).
			Items: []models.SaleItem{{
				ProductID:     piece.ID,
				ProductName:   piece.Name + " - " + fmtLength(req.Length) + " m",
				Quantity:      1,
				Price:         amount,
				OriginalPrice: amount,
			}},
		}
		sale.CompanyID = companyID
		for i := range sale.Items {
			sale.Items[i].CompanyID = companyID
		}
		if err := tx.Create(&sale).Error; err != nil {
			return err
		}
		link := models.FiberPieceSale{
			FiberPieceID:  piece.ID,
			PieceName:     piece.Name,
			SaleID:        sale.ID,
			SaleItemID:    sale.Items[0].ID,
			Length:        req.Length,
			PricePerMeter: piece.PricePerMeter,
		}
		link.CompanyID = companyID
		if err := tx.Create(&link).Error; err != nil {
			return err
		}
		piece.RemainingLength = roundLength(piece.RemainingLength - req.Length)
		return tx.Model(&models.FiberPiece{}).Where("id = ?", piece.ID).
			Update("remaining_length", piece.RemainingLength).Error
	})
	if err != nil {
		fiberPieceErrorResponse(c, err, "Failed to sell fiber")
		return
	}
	utils.SuccessResponse(c, "Fiber sold", gin.H{"piece": piece, "sale": sale})
}

// GetFiberPieceSale returns the fiber details of a sale (meters sold, already
// returned, price per meter) for the Sales page's Return popup.
func GetFiberPieceSale(c *gin.Context) {
	companyID, ok := fiberPieceCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, http.StatusBadRequest, "Company ID is required", nil)
		return
	}
	saleID, err := uuid.Parse(c.Param("saleId"))
	if err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid sale id", nil)
		return
	}
	var link models.FiberPieceSale
	if err := config.DB.Scopes(models.TenantScope(companyID)).
		Where("sale_id = ?", saleID).First(&link).Error; err != nil {
		utils.ErrorResponse(c, http.StatusNotFound, "This sale has no fiber details", nil)
		return
	}
	utils.SuccessResponse(c, "Fiber sale", gin.H{
		"link":            link,
		"remainingLength": roundLength(math.Max(0, link.Length-link.ReturnedLength)),
	})
}

// ReturnFiberPieceSale returns some (or all) meters of a fiber sale: the
// meters go back on the piece, the sale total goes down by meters x price per
// meter, a return invoice is saved, and the sale becomes "returned" once all
// its meters are back.
func ReturnFiberPieceSale(c *gin.Context) {
	companyID, ok := fiberPieceCompanyID(c)
	if !ok {
		utils.ErrorResponse(c, http.StatusBadRequest, "Company ID is required", nil)
		return
	}
	saleID, err := uuid.Parse(c.Param("saleId"))
	if err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid sale id", nil)
		return
	}
	var req fiberPieceReturnRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.ErrorResponse(c, http.StatusBadRequest, "Invalid input", err.Error())
		return
	}
	req.Length = roundLength(req.Length)
	if req.Length <= 0 {
		utils.ErrorResponse(c, http.StatusBadRequest, "Return length must be greater than 0", nil)
		return
	}

	returnedByName := ""
	var returnedByID *uuid.UUID
	if v, ok := c.Get("userID"); ok {
		if uid, ok := v.(uuid.UUID); ok {
			returnedByID = &uid
			var u models.User
			if config.DB.Select("name").First(&u, "id = ?", uid).Error == nil {
				returnedByName = u.Name
			}
		}
	}

	var saleReturn models.SaleReturn
	var allReturned bool
	err = config.DB.Transaction(func(tx *gorm.DB) error {
		var sale models.Sale
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Scopes(models.TenantScope(companyID)).
			Preload("Items").First(&sale, "id = ?", saleID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return &fiberPieceInputError{"Sale not found"}
			}
			return err
		}
		if sale.Status == "returned" {
			return &fiberPieceInputError{"This sale has already been returned."}
		}
		if sale.Status == "replaced" {
			return &fiberPieceInputError{"A replaced sale cannot be returned."}
		}
		var link models.FiberPieceSale
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Scopes(models.TenantScope(companyID)).
			Where("sale_id = ?", sale.ID).First(&link).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return &fiberPieceInputError{"This sale has no fiber details to return by length."}
			}
			return err
		}
		left := roundLength(link.Length - link.ReturnedLength)
		if left <= 0 {
			return &fiberPieceInputError{"All of this fiber has already been returned."}
		}
		if req.Length > left+lengthEps {
			return &fiberPieceInputError{"Only " + fmtLength(left) + " m of this sale can be returned"}
		}
		allReturned = math.Abs(req.Length-left) <= lengthEps
		amount := roundPOSMoney(req.Length * link.PricePerMeter)
		if allReturned || amount > sale.TotalAmount {
			amount = roundPOSMoney(sale.TotalAmount) // whatever is left of the sale
		}

		// Meters back on the piece (even if the piece was deleted later).
		if err := tx.Unscoped().Model(&models.FiberPiece{}).
			Where("id = ? AND company_id = ?", link.FiberPieceID, companyID).
			Update("remaining_length", gorm.Expr("remaining_length + ?", req.Length)).Error; err != nil {
			return err
		}
		newReturned := roundLength(link.ReturnedLength + req.Length)
		if err := tx.Model(&models.FiberPieceSale{}).Where("id = ?", link.ID).
			Update("returned_length", newReturned).Error; err != nil {
			return err
		}

		// The sale line now describes what is still sold.
		stillSold := roundLength(link.Length - newReturned)
		newTotal := roundPOSMoney(math.Max(0, sale.TotalAmount-amount))
		for _, it := range sale.Items {
			if it.ID != link.SaleItemID {
				continue
			}
			updates := map[string]interface{}{"price": newTotal}
			if !allReturned {
				updates["product_name"] = link.PieceName + " - " + fmtLength(stillSold) + " m"
			}
			if err := tx.Model(&models.SaleItem{}).Where("id = ?", it.ID).Updates(updates).Error; err != nil {
				return err
			}
		}
		saleUpdates := map[string]interface{}{
			"total_amount":    newTotal,
			"returned_amount": roundPOSMoney(sale.ReturnedAmount + amount),
		}
		if allReturned {
			saleUpdates["status"] = "returned"
		}
		if err := tx.Model(&models.Sale{}).Where("id = ?", sale.ID).Updates(saleUpdates).Error; err != nil {
			return err
		}

		// Return invoice, shown in the sale's Return Invoice tab.
		saleReturn = models.SaleReturn{
			SaleID:         sale.ID,
			ReturnDate:     utils.PKNow().Format(time.RFC3339),
			Subtotal:       amount,
			TotalAmount:    amount,
			ReturnedByID:   returnedByID,
			ReturnedByName: returnedByName,
			Items: []models.SaleReturnItem{{
				TenantModel: models.TenantModel{CompanyID: companyID},
				SaleItemID:  link.SaleItemID,
				ProductID:   link.FiberPieceID,
				ProductName: link.PieceName + " - " + fmtLength(req.Length) + " m",
				Quantity:    1,
				Price:       amount,
				Amount:      amount,
			}},
		}
		saleReturn.CompanyID = companyID
		return tx.Create(&saleReturn).Error
	})
	if err != nil {
		fiberPieceErrorResponse(c, err, "Failed to return the fiber")
		return
	}
	utils.SuccessResponse(c, "Fiber returned", gin.H{"return": saleReturn, "allReturned": allReturned})
}

// restoreFiberPieceLength puts the meters of a fiber sale line back on its
// piece when the whole sale is returned / replaced / a held sale is deleted.
// It reports false when the line is not a fiber piece (a real product), so
// normal stock is restored instead.
func restoreFiberPieceLength(tx *gorm.DB, companyID, pieceID uuid.UUID, saleItemID uuid.UUID, qty int) (bool, error) {
	if pieceID == uuid.Nil {
		return false, nil
	}
	var piece models.FiberPiece
	if err := tx.Unscoped().Select("id").
		Where("id = ? AND company_id = ?", pieceID, companyID).First(&piece).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, nil // not a fiber piece
		}
		return false, err
	}

	meters := float64(qty) // first version: the line's quantity was the meters
	if saleItemID != uuid.Nil {
		var link models.FiberPieceSale
		err := tx.Where("sale_item_id = ? AND company_id = ?", saleItemID, companyID).First(&link).Error
		if err == nil {
			meters = roundLength(link.Length - link.ReturnedLength)
			if err := tx.Model(&models.FiberPieceSale{}).Where("id = ?", link.ID).
				Update("returned_length", link.Length).Error; err != nil {
				return false, err
			}
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return false, err
		}
	}
	if meters <= 0 {
		return true, nil
	}
	if err := tx.Unscoped().Model(&models.FiberPiece{}).
		Where("id = ? AND company_id = ?", pieceID, companyID).
		Update("remaining_length", gorm.Expr("remaining_length + ?", meters)).Error; err != nil {
		return false, err
	}
	return true, nil
}
