package models

// FiberPiece is a roll / piece of fiber cable kept in stock by length (whole
// meters) and sold by the meter from the Sales > Fiber Pieces page.
//
// Selling records a normal POS Sale (walk-in, cash) whose single line has
// ProductID = this piece's ID, Quantity = meters sold and Price = price per
// meter. Because of that, returning the sale (full or partial) puts the meters
// back on the piece (see revertSaleStock / restoreFiberPieceLength).
type FiberPiece struct {
	TenantModel
	Name            string  `gorm:"type:varchar(255);not null" json:"name"`
	TotalLength     int     `gorm:"not null;default:0" json:"totalLength"`     // meters added
	RemainingLength int     `gorm:"not null;default:0" json:"remainingLength"` // meters still in stock
	PricePerMeter   float64 `gorm:"type:decimal(10,2);not null;default:0" json:"pricePerMeter"`
	CreatedByName   string  `gorm:"type:varchar(255)" json:"createdByName"`
}
