package controllers

import (
	"net/http"
	"strings"
	"time"

	"awesomeProject/middleware"
	"awesomeProject/utils"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// GetServerTime returns the server's trusted clock in Pakistan time (GMT+5).
// Web and mobile clients use it to correct a device whose clock is wrong.
// Public on purpose: it exposes nothing but the current time.
func GetServerTime(c *gin.Context) {
	now := utils.PKNow()
	c.JSON(http.StatusOK, gin.H{
		"serverTime":    now.Format(time.RFC3339),
		"date":          now.Format("2006-01-02"),
		"unixMs":        now.UnixMilli(),
		"timezone":      utils.PKTimeZone,
		"offsetMinutes": 300,
	})
}

// paymentDateExtras carries optional fields sent with a payment that are not
// stored on the Payment model.
type paymentDateExtras struct {
	// CollectedAt is the corrected time the money was actually collected
	// (sent by mobile for entries recorded offline and synced later).
	CollectedAt string `json:"collectedAt"`
}

// pkDateOf converts a "YYYY-MM-DD" or RFC3339 value into a Pakistan
// calendar date ("YYYY-MM-DD"). ok is false when the value can't be read.
func pkDateOf(v string) (string, bool) {
	v = strings.TrimSpace(v)
	if v == "" {
		return "", false
	}
	if t, err := time.Parse(time.RFC3339, v); err == nil {
		return t.In(utils.PKT).Format("2006-01-02"), true
	}
	if len(v) >= 10 {
		if t, err := time.Parse("2006-01-02", v[:10]); err == nil {
			return t.Format("2006-01-02"), true
		}
	}
	return "", false
}

// isPaymentDateAdmin reports whether the caller may choose any payment date.
// Uses the role from the token, falling back to the stored company role.
func isPaymentDateAdmin(c *gin.Context, companyID uuid.UUID) bool {
	if rv, ok := c.Get("roleInCompany"); ok {
		if r, ok := rv.(string); ok {
			switch strings.ToLower(strings.TrimSpace(r)) {
			case "admin", "owner":
				return true
			}
		}
	}
	if uv, ok := c.Get("userID"); ok {
		if userID, ok := uv.(uuid.UUID); ok {
			return isDemandAdmin(userID, companyID)
		}
	}
	return false
}

// resolvePaymentDate decides which date a new payment is saved with, using
// the server's Pakistan clock so a wrong device clock can't change it.
//   - admin / owner: may pick any date; only a missing date becomes today.
//   - collectedAt sent (offline entry synced later): its Pakistan date, no age
//     limit, but never in the future.
//   - current mobile app (no collectedAt yet, may be an offline sync): keeps
//     its date, but never in the future.
//   - everyone else (web): always today in Pakistan time.
func resolvePaymentDate(c *gin.Context, companyID uuid.UUID, sent string, extras paymentDateExtras) string {
	today := utils.PKToday()
	notFuture := func(d string) string {
		if d > today { // "YYYY-MM-DD" strings compare in date order
			return today
		}
		return d
	}

	if isPaymentDateAdmin(c, companyID) {
		if strings.TrimSpace(sent) == "" {
			return today
		}
		return sent
	}
	if d, ok := pkDateOf(extras.CollectedAt); ok {
		return notFuture(d)
	}
	if strings.EqualFold(c.GetHeader(middleware.ClientPlatformHeader), "mobile") {
		if d, ok := pkDateOf(sent); ok {
			return notFuture(d)
		}
		return today
	}
	return today
}
