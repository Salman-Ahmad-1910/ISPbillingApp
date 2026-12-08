package utils

import "time"

// Pakistan Standard Time (GMT+5). Pakistan has no daylight saving, so a fixed
// offset is always correct and needs no time-zone database on the server.
//
// The server and its database run on UTC. Every calendar date or time the app
// writes (payment dates, bill dates, log dates, "today", "this month") is taken
// from the server's own clock - which is synced and trustworthy, unlike a
// phone's or PC's clock - and expressed in Pakistan time.
var PKT = time.FixedZone("PKT", 5*60*60)

// PKTimeZone is the IANA name used for the database session (see config/db.go).
const PKTimeZone = "Asia/Karachi"

// PKNow is the current server time in Pakistan time.
func PKNow() time.Time { return time.Now().In(PKT) }

// PKToday is today's date in Pakistan as YYYY-MM-DD.
func PKToday() string { return PKNow().Format("2006-01-02") }
