package models

import "github.com/google/uuid"

// SaleTypeFiberPiece tags a sale made from the Inventory > Fiber Pieces page (or a
// POS cart of only fiber pieces). It is listed with the normal POS sales; its Return button returns fiber by length.
const SaleTypeFiberPiece = "fiber_piece"

// FiberPiece is a roll / piece of fiber cable kept in stock by length (meters,
// up to 2 decimals) and sold by the meter from the Fiber Pieces page or the POS.
//
// OLD (first version): lengths were whole meters (int) and a sale line stored
// the meters as its quantity. Lengths are now decimal and each sale's exact
// meters are kept in FiberPieceSale.
type FiberPiece struct {
	TenantModel
	Name            string  `gorm:"type:varchar(255);not null" json:"name"`
	TotalLength     float64 `gorm:"type:decimal(12,2);not null;default:0" json:"totalLength"`     // meters added
	RemainingLength float64 `gorm:"type:decimal(12,2);not null;default:0" json:"remainingLength"` // meters still in stock
	PricePerMeter   float64 `gorm:"type:decimal(10,2);not null;default:0" json:"pricePerMeter"`
	CreatedByName   string  `gorm:"type:varchar(255)" json:"createdByName"`
}

// FiberPieceSale links a sale to the fiber piece it came from and keeps the
// exact meters sold and returned, so a sale can be returned partly by length
// (e.g. 20 m of 50 m) and the meters go back on the piece.
type FiberPieceSale struct {
	TenantModel
	FiberPieceID   uuid.UUID `gorm:"type:uuid;not null;index" json:"fiberPieceId"`
	PieceName      string    `gorm:"type:varchar(255)" json:"pieceName"`
	SaleID         uuid.UUID `gorm:"type:uuid;not null;index" json:"saleId"`
	SaleItemID     uuid.UUID `gorm:"type:uuid;index" json:"saleItemId"`
	Length         float64   `gorm:"type:decimal(12,2);not null" json:"length"`
	PricePerMeter  float64   `gorm:"type:decimal(10,2);not null" json:"pricePerMeter"`
	ReturnedLength float64   `gorm:"type:decimal(12,2);not null;default:0" json:"returnedLength"`
}
