package controllers

import (
	"errors"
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

// Sales > Fiber Pieces: fiber cable kept by length (whole meters) with a price
// per meter. Selling some meters records a normal walk-in cash POS sale and
// takes the meters off the piece.

type fiberPieceRequest struct {
	Name          string  `json:"name"`
	TotalLength   int     `json:"totalLength"`
	PricePerMeter float64 `json:"pricePerMeter"`
}

type fiberPieceSellRequest struct {
	Length int `json:"length"`
}

// fiberPieceInputError is a user mistake (400), not a server failure.
type fiberPieceInputError struct{ msg string }

func (e *fiberPieceInputError) Error() string { return e.msg }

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
	switch {
	case r.Name == "":
		return "Fiber name is required"
	case r.TotalLength <= 0:
		return "Length must be at least 1 meter"
	case r.PricePerMeter < 0:
		return "Price per meter cannot be negative"
	}
	return ""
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
		sold := piece.TotalLength - piece.RemainingLength
		if sold < 0 {
			sold = 0
		}
		if req.TotalLength < sold {
			return &fiberPieceInputError{"Length cannot be less than the " + strconv.Itoa(sold) + " m already sold"}
		}
		piece.Name = req.Name
		piece.PricePerMeter = roundPOSMoney(req.PricePerMeter)
		piece.TotalLength = req.TotalLength
		piece.RemainingLength = req.TotalLength - sold
		return tx.Model(&models.FiberPiece{}).Where("id = ?", piece.ID).Updates(map[string]interface{}{
			"name":             piece.Name,
			"price_per_meter":  piece.PricePerMeter,
			"total_length":     piece.TotalLength,
			"remaining_length": piece.RemainingLength,
		}).Error
	})
	var inputErr *fiberPieceInputError
	if errors.As(err, &inputErr) {
		utils.ErrorResponse(c, http.StatusBadRequest, inputErr.msg, inputErr.msg)
		return
	}
	if err != nil {
		utils.ErrorResponse(c, http.StatusInternalServerError, "Failed to update fiber piece", err.Error())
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

// SellFiberPiece sells some meters: it records a walk-in cash POS sale
// (amount = meters x price per meter) and takes the meters off the piece, in
// one transaction so the length can never be sold twice.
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
	if req.Length <= 0 {
		utils.ErrorResponse(c, http.StatusBadRequest, "Length must be at least 1 meter", nil)
		return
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
		if req.Length > piece.RemainingLength {
			return &fiberPieceInputError{"Only " + strconv.Itoa(piece.RemainingLength) + " m of " + piece.Name + " is left"}
		}
		amount := roundPOSMoney(float64(req.Length) * piece.PricePerMeter)
		sale = models.Sale{
			SubscriberID:   uuid.Nil, // walk-in
			SubscriberName: "",       // shown as "Walk-in" on the Sales page
			TotalAmount:    amount,
			TaxAmount:      0,
			PaymentMethod:  "cash",
			Date:           utils.PKNow().Format(time.RFC3339),
			Status:         "completed",
			SaleType:       models.SaleTypePOS, // a normal counter sale, like POS
			Items: []models.SaleItem{{
				ProductID:     piece.ID,
				ProductName:   piece.Name + " (fiber, per meter)",
				Quantity:      req.Length,
				Price:         piece.PricePerMeter,
				OriginalPrice: piece.PricePerMeter,
			}},
		}
		sale.CompanyID = companyID
		for i := range sale.Items {
			sale.Items[i].CompanyID = companyID
		}
		if err := tx.Create(&sale).Error; err != nil {
			return err
		}
		piece.RemainingLength -= req.Length
		return tx.Model(&models.FiberPiece{}).Where("id = ?", piece.ID).
			Update("remaining_length", piece.RemainingLength).Error
	})
	var inputErr *fiberPieceInputError
	if errors.As(err, &inputErr) {
		utils.ErrorResponse(c, http.StatusBadRequest, inputErr.msg, inputErr.msg)
		return
	}
	if err != nil {
		utils.ErrorResponse(c, http.StatusInternalServerError, "Failed to sell fiber", err.Error())
		return
	}
	utils.SuccessResponse(c, "Fiber sold", gin.H{"piece": piece, "sale": sale})
}

// restoreFiberPieceLength puts returned meters back on a fiber piece. It is
// called for every returned sale line; it reports false when the line is not a
// fiber piece (its ProductID is a real product), so normal stock is restored.
func restoreFiberPieceLength(tx *gorm.DB, companyID, pieceID uuid.UUID, meters int) (bool, error) {
	if meters <= 0 || pieceID == uuid.Nil {
		return false, nil
	}
	res := tx.Model(&models.FiberPiece{}).
		Where("id = ? AND company_id = ?", pieceID, companyID).
		Update("remaining_length", gorm.Expr("remaining_length + ?", meters))
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected > 0, nil
}
