package models

import (
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

// Complaint handles customer tickets
type Complaint struct {
	TenantModel
	SubscriberID   uuid.UUID  `gorm:"type:uuid;not null;index" json:"subscriberId"`
	SubscriberName string     `gorm:"type:varchar(255)" json:"subscriberName"`
	Phone          string     `gorm:"type:varchar(50)" json:"phone"`
	Address        string     `gorm:"type:text" json:"address"`
	Type           string     `gorm:"type:varchar(50)" json:"type"` // internet, cable, both
	Subject        string     `gorm:"type:varchar(255)" json:"subject"`
	Department     string     `gorm:"type:varchar(100)" json:"department"`               // technical, cro-support, technician, subscriber-support-desk, subscriber-care-support, finance
	Priority       string     `gorm:"type:varchar(20);default:'medium'" json:"priority"` // low, medium, high
	Deadline       string     `gorm:"type:varchar(50)" json:"deadline"`
	Category       string     `gorm:"type:varchar(50);not null" json:"category"` // network, billing, service
	Description    string     `gorm:"type:text;not null" json:"description"`
	Status         string     `gorm:"type:varchar(50);default:'open'" json:"status"` // open, in-progress, resolved, closed
	AssignedToID   *uuid.UUID `gorm:"type:uuid" json:"assignedToId"`
	// AssignedToIDs stores every assignee as a comma-separated list of UUIDs, so
	// one complaint can be allocated to several staff at once. AssignedToID
	// mirrors the first entry to keep single-assignee consumers working.
	AssignedToIDs string `gorm:"type:text" json:"assignedToIds"`
	ResolvedAt    string `gorm:"type:varchar(50)" json:"resolvedAt"`
}

// BeforeSave normalises AssignedToIDs and keeps AssignedToID in sync with the
// first assignee, so the single- and multi-assignee fields never disagree no
// matter which one the client sent.
func (c *Complaint) BeforeSave(tx *gorm.DB) error {
	c.stampResolvedAt(tx)

	ids := splitComplaintAssigneeIDs(c.AssignedToIDs)

	if len(ids) == 0 && c.AssignedToID != nil {
		if primary := c.AssignedToID.String(); primary != "" && primary != "00000000-0000-0000-0000-000000000000" {
			ids = []string{primary}
		}
	}

	c.AssignedToIDs = strings.Join(ids, ",")

	if len(ids) == 0 {
		c.AssignedToID = nil
		return nil
	}

	primary, _ := uuid.Parse(ids[0])
	c.AssignedToID = &primary
	return nil
}

// complaintPKT is Pakistan time (GMT+5). models cannot import utils (utils
// imports models), so the zone is declared here as well.
var complaintPKT = time.FixedZone("PKT", 5*60*60)

// IsComplaintResolved reports whether a complaint status counts as solved.
func IsComplaintResolved(status string) bool {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "done", "resolved", "closed":
		return true
	}
	return false
}

// stampResolvedAt records when a complaint was solved, so reports can filter
// by resolved date. The first time a complaint moves into a solved status it
// gets the current Pakistan time; later saves keep that original time even if
// the client sends the field empty. Reopening a complaint clears it.
func (c *Complaint) stampResolvedAt(tx *gorm.DB) {
	if !IsComplaintResolved(c.Status) {
		c.ResolvedAt = ""
		return
	}
	if strings.TrimSpace(c.ResolvedAt) != "" {
		return
	}

	if c.ID != uuid.Nil {
		var prev struct {
			Status     string
			ResolvedAt string
		}
		tx.Session(&gorm.Session{NewDB: true}).
			Model(&Complaint{}).
			Select("status, resolved_at").
			Where("id = ?", c.ID).
			Limit(1).
			Scan(&prev)
		if IsComplaintResolved(prev.Status) && strings.TrimSpace(prev.ResolvedAt) != "" {
			c.ResolvedAt = prev.ResolvedAt
			return
		}
	}

	c.ResolvedAt = time.Now().In(complaintPKT).Format(time.RFC3339)
}

// splitComplaintAssigneeIDs cleans a comma-separated assignee list, dropping
// blanks, duplicates and values that are not valid UUIDs.
func splitComplaintAssigneeIDs(raw string) []string {
	var ids []string
	for _, part := range strings.Split(raw, ",") {
		id := strings.TrimSpace(part)
		if id == "" {
			continue
		}
		parsed, err := uuid.Parse(id)
		if err != nil {
			continue
		}
		normalized := parsed.String()
		if !containsString(ids, normalized) {
			ids = append(ids, normalized)
		}
	}
	return ids
}

func containsString(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}

// ComplaintSubject defines predefined complaint subjects organized by type
type ComplaintSubject struct {
	TenantModel
	Subject string `gorm:"type:varchar(255);not null" json:"subject"`
	Type    string `gorm:"type:varchar(50);not null" json:"type"` // Internet, Cable
}

// ComplaintType defines complaint type categories
type ComplaintType struct {
	TenantModel
	Name string `gorm:"type:varchar(100);not null" json:"name"`
}

// Staff HR definition
type Staff struct {
	TenantModel
	Name           string     `gorm:"type:varchar(255);not null" json:"name"`
	Email          string     `gorm:"type:varchar(255)" json:"email"`
	Phone          string     `gorm:"type:varchar(20);not null" json:"phone"`
	SecondaryPhone string     `gorm:"type:varchar(20)" json:"secondaryPhone"`
	Designation    string     `gorm:"type:varchar(100);not null" json:"designation"`
	Department     string     `gorm:"type:varchar(50);not null" json:"department"` // technical, recovery, sales, admin
	Salary         float64    `gorm:"type:decimal(10,2);not null" json:"salary"`
	AreaID         *uuid.UUID `gorm:"type:uuid" json:"areaId"`

	// Personal Information
	Gender        string `gorm:"type:varchar(20)" json:"gender"`
	MaritalStatus string `gorm:"type:varchar(20)" json:"maritalStatus"`
	FatherName    string `gorm:"type:varchar(255)" json:"fatherName"`
	NIC           string `gorm:"type:varchar(50)" json:"nic"`
	Address       string `gorm:"type:text" json:"address"`

	// Accounts
	BasicPay     float64 `gorm:"type:decimal(10,2);default:0" json:"basicPay"`
	LeaveAllow   float64 `gorm:"type:decimal(10,2);default:0" json:"leaveAllow"`
	PaymentMode  string  `gorm:"type:varchar(20)" json:"paymentMode"` // cash, bank
	BankName     string  `gorm:"type:varchar(255)" json:"bankName"`
	AccountTitle string  `gorm:"type:varchar(255)" json:"accountTitle"`
	AccountNo    string  `gorm:"type:varchar(100)" json:"accountNo"`

	// Employment
	AppointedDate string `gorm:"type:varchar(50)" json:"appointedDate"`
	Technical     string `gorm:"type:varchar(10)" json:"technical"`                // yes, no
	Status        string `gorm:"type:varchar(20);default:'working'" json:"status"` // working, left
	LeaveDate     string `gorm:"type:varchar(50)" json:"leaveDate"`
	PlainPassword string `gorm:"type:varchar(255)" json:"plainPassword"`

	// Attachments (base64 data URLs)
	CNICFront     string `gorm:"type:text" json:"cnicFront"`
	CNICBack      string `gorm:"type:text" json:"cnicBack"`
	EmployeeImage string `gorm:"type:text" json:"employeeImage"`
	CV            string `gorm:"type:text" json:"cv"`

	Qualifications []StaffQualification `gorm:"foreignKey:StaffID" json:"qualifications"`
	Experiences    []StaffExperience    `gorm:"foreignKey:StaffID" json:"experiences"`
	WorkTimes      []StaffWorkTime      `gorm:"foreignKey:StaffID" json:"workTimes"`
}

// StaffQualification individual education entry on a staff member
type StaffQualification struct {
	TenantModel
	StaffID       uuid.UUID `gorm:"type:uuid;not null;index" json:"staffId"`
	Qualification string    `gorm:"type:varchar(100)" json:"qualification"`
	Institute     string    `gorm:"type:varchar(255)" json:"institute"`
	StartDate     string    `gorm:"type:varchar(50)" json:"startDate"`
	EndDate       string    `gorm:"type:varchar(50)" json:"endDate"`
	ObtainedMarks string    `gorm:"type:varchar(50)" json:"obtainedMarks"`
	Grade         string    `gorm:"type:varchar(20)" json:"grade"`
	MajorSubject  string    `gorm:"type:varchar(255)" json:"majorSubject"`
}

// StaffExperience individual work experience entry on a staff member
type StaffExperience struct {
	TenantModel
	StaffID      uuid.UUID `gorm:"type:uuid;not null;index" json:"staffId"`
	Organization string    `gorm:"type:varchar(255)" json:"organization"`
	Designation  string    `gorm:"type:varchar(100)" json:"designation"`
	StartDate    string    `gorm:"type:varchar(50)" json:"startDate"`
	EndDate      string    `gorm:"type:varchar(50)" json:"endDate"`
	Description  string    `gorm:"type:text" json:"description"`
}

// StaffWorkTime working hours entry for a staff member
type StaffWorkTime struct {
	TenantModel
	StaffID   uuid.UUID `gorm:"type:uuid;not null;index" json:"staffId"`
	Day       string    `gorm:"type:varchar(20)" json:"day"`
	StartTime string    `gorm:"type:varchar(20)" json:"startTime"`
	EndTime   string    `gorm:"type:varchar(20)" json:"endTime"`
}

// StaffDepartment configurable staff department
type StaffDepartment struct {
	TenantModel
	Name string `gorm:"type:varchar(100);not null" json:"name"`
}

// Recovery Officer definition
type RecoveryOfficer struct {
	TenantModel
	Name           string     `gorm:"type:varchar(255);not null" json:"name"`
	Email          string     `gorm:"type:varchar(255);not null" json:"email"`
	Password       string     `gorm:"type:varchar(255);not null" json:"-"` // Hidden in JSON
	Phone          string     `gorm:"type:varchar(20);not null" json:"phone"`
	SecondaryPhone string     `gorm:"type:varchar(20)" json:"secondaryPhone"`
	AreaID         *uuid.UUID `gorm:"type:uuid" json:"areaId"`
	Status         string     `gorm:"type:varchar(20);default:'active'" json:"status"`
}

// Attendance tracking
type Attendance struct {
	TenantModel
	StaffID   uuid.UUID `gorm:"type:uuid;not null;index" json:"staffId"`
	StaffName string    `gorm:"type:varchar(255)" json:"staffName"`
	Date      string    `gorm:"type:varchar(50);not null" json:"date"`
	Status    string    `gorm:"type:varchar(20);not null" json:"status"` // present, absent, late, leave
	CheckIn   string    `gorm:"type:varchar(20)" json:"checkIn"`
	CheckOut  string    `gorm:"type:varchar(20)" json:"checkOut"`
}

// AdvanceLoan employee loans
type AdvanceLoan struct {
	TenantModel
	StaffID         uuid.UUID `gorm:"type:uuid;not null;index" json:"staffId"`
	StaffName       string    `gorm:"type:varchar(255)" json:"staffName"`
	Category        string    `gorm:"type:varchar(20);default:'advance'" json:"category"`
	Direction       string    `gorm:"type:varchar(20);default:'issue'" json:"direction"`
	Amount          float64   `gorm:"type:decimal(10,2);not null" json:"amount"`
	Date            string    `gorm:"type:varchar(50);not null" json:"date"`
	ReturnValue     float64   `gorm:"type:decimal(10,2);default:0" json:"returnValue"`
	TransactionType string    `gorm:"type:varchar(50);default:'cash'" json:"transactionType"`
	Comments        string    `gorm:"type:text" json:"comments"`
	Description     string    `gorm:"type:text;not null" json:"description"`
	RepaymentStatus string    `gorm:"type:varchar(20);default:'pending'" json:"repaymentStatus"`
	// SalaryPaymentID is set once this advance has been settled by a salary
	// payment (deducted from it). Open advances have it NULL.
	SalaryPaymentID *uuid.UUID `gorm:"type:uuid;index" json:"salaryPaymentId"`
}

// AdvanceTransactionSalaryDeduction marks the "return" row that a salary
// payment writes for the advance money it deducted.
const AdvanceTransactionSalaryDeduction = "salary_deduction"

// BeforeSave keeps the salary link when an advance is edited from the Advance
// page: the form does not send salaryPaymentId, and the generic update saves
// every column, so without this an edit would unlink the advance and the next
// salary would deduct it a second time.
func (a *AdvanceLoan) BeforeSave(tx *gorm.DB) error {
	if a.SalaryPaymentID != nil || a.ID == uuid.Nil {
		return nil
	}
	var prev struct {
		SalaryPaymentID *uuid.UUID
	}
	tx.Session(&gorm.Session{NewDB: true}).
		Model(&AdvanceLoan{}).
		Select("salary_payment_id").
		Where("id = ?", a.ID).
		Limit(1).
		Scan(&prev)
	if prev.SalaryPaymentID != nil {
		a.SalaryPaymentID = prev.SalaryPaymentID
	}
	return nil
}

// SalaryPayment monthly salary payout for a staff member
type SalaryPayment struct {
	TenantModel
	StaffID        uuid.UUID `gorm:"type:uuid;not null;index" json:"staffId"`
	StaffName      string    `gorm:"type:varchar(255)" json:"staffName"`
	Month          string    `gorm:"type:varchar(20);not null" json:"month"`
	Year           int       `gorm:"not null" json:"year"`
	Salary         float64   `gorm:"type:decimal(10,2);default:0" json:"salary"`
	BasicPay       float64   `gorm:"type:decimal(10,2);default:0" json:"basicPay"`
	LeaveAllow     float64   `gorm:"type:decimal(10,2);default:0" json:"leaveAllow"`
	OtherAllowance float64   `gorm:"type:decimal(10,2);default:0" json:"otherAllowance"`
	Deduction      float64   `gorm:"type:decimal(10,2);default:0" json:"deduction"`
	// AdvanceDeduction is the staff advance money taken out of this salary.
	AdvanceDeduction float64 `gorm:"type:decimal(10,2);default:0" json:"advanceDeduction"`
	NetPay           float64 `gorm:"type:decimal(10,2);default:0" json:"netPay"`
	PaymentMode      string  `gorm:"type:varchar(20)" json:"paymentMode"`
	PaidAt           string  `gorm:"type:varchar(50)" json:"paidAt"`
}

// InventoryItem POS / Stock management for routers and accessories
type InventoryItem struct {
	TenantModel
	Name         string     `gorm:"type:varchar(255);not null" json:"name"`
	Type         string     `gorm:"type:varchar(50);not null" json:"type"` // router, ont, cable, accessory
	Stock        int        `gorm:"not null;default:0" json:"stock"`
	Price        float64    `gorm:"type:decimal(10,2);not null" json:"price"`
	Status       string     `gorm:"type:varchar(50);default:'in_stock'" json:"status"` // in_stock, assigned, damaged, returned
	SubscriberID *uuid.UUID `gorm:"type:uuid" json:"subscriberId"`
}

// RecoveryTransaction track cash floats
type RecoveryTransaction struct {
	TenantModel
	OfficerID   uuid.UUID `gorm:"type:uuid;not null;index" json:"officerId"`
	Date        string    `gorm:"type:varchar(50);not null" json:"date"`
	Description string    `gorm:"type:text;not null" json:"description"`
	Type        string    `gorm:"type:varchar(20);not null" json:"type"` // credit, debit
	Amount      float64   `gorm:"type:decimal(10,2);not null" json:"amount"`
}

// TableName specifies the exact table name
func (RecoveryTransaction) TableName() string {
	return "recovery_transactions"
}

// AlertTemplate for automated notifications
type AlertTemplate struct {
	TenantModel
	TemplateID       string `gorm:"type:varchar(100);not null;index" json:"templateId"` // invoice-generated, etc.
	Title            string `gorm:"type:varchar(255);not null" json:"title"`
	Description      string `gorm:"type:text" json:"description"`
	SMSEnabled       bool   `gorm:"default:true" json:"smsEnabled"`
	SMSTemplate      string `gorm:"type:text" json:"smsTemplate"`
	WhatsAppEnabled  bool   `gorm:"default:true" json:"whatsAppEnabled"`
	WhatsAppTemplate string `gorm:"type:text" json:"whatsAppTemplate"`
}

// SystemConfig for global application settings
type SystemConfig struct {
	TenantModel
	AppName               string `gorm:"type:varchar(255);not null" json:"appName"`
	DefaultCurrency       string `gorm:"type:varchar(10);default:'PKR'" json:"defaultCurrency"`
	AutoSuspend           bool   `gorm:"default:true" json:"autoSuspend"`
	GracePeriod           int    `gorm:"default:3" json:"gracePeriod"`
	InvoiceTemplate       string `gorm:"type:text" json:"invoiceTemplate"`
	SMSGateway            string `gorm:"type:varchar(255)" json:"smsGateway"`
	WhatsAppGateway       string `gorm:"type:varchar(255)" json:"whatsAppGateway"`
	WhatsAppPhoneNumberID string `gorm:"type:varchar(255)" json:"whatsAppPhoneNumberId"`
	InvoiceSms            string `gorm:"type:text" json:"invoiceSms"`
	Enable2FA             bool   `gorm:"default:false" json:"enable2fa"`
	SessionTimeout        int    `gorm:"default:60" json:"sessionTimeout"`
}

// Message for SMS/notification management (draft, sent, outbox)
type Message struct {
	TenantModel
	Status      string `gorm:"type:varchar(20);default:'draft';index" json:"status"` // draft, sent, outbox
	EntityID    string `gorm:"type:varchar(50)" json:"entityId"`
	InternetID  string `gorm:"type:varchar(50)" json:"internetId"`
	Name        string `gorm:"type:varchar(255)" json:"name"`
	MobileNo    string `gorm:"type:varchar(50)" json:"mobileNo"`
	Phone       string `gorm:"type:varchar(50)" json:"phone"`
	Address     string `gorm:"type:text" json:"address"`
	MessageType string `gorm:"type:varchar(100)" json:"messageType"`
	MessageText string `gorm:"type:text" json:"messageText"`
	SentBy      string `gorm:"type:varchar(100)" json:"sentBy"`
	SendedAt    string `gorm:"type:varchar(50)" json:"sendedAt"`
	SendTo      string `gorm:"type:varchar(50)" json:"sendTo"` // Subscriber, Dealer, Inquiry, Staff, Admin, Other
}

// TableName specifies the exact table name
func (Message) TableName() string {
	return "messages"
}

// SupportTicket for customer/system help desk
type SupportTicket struct {
	TenantModel
	UserID   uuid.UUID `gorm:"type:uuid;not null;index" json:"userId"`
	Subject  string    `gorm:"type:varchar(255);not null" json:"subject"`
	Message  string    `gorm:"type:text;not null" json:"message"`
	Status   string    `gorm:"type:varchar(20);default:'open'" json:"status"`     // open, closed
	Priority string    `gorm:"type:varchar(20);default:'medium'" json:"priority"` // low, medium, high

	// Temporarily comment out relationship to test migration
	// User User `gorm:"foreignKey:UserID" json:"user,omitempty"`
}

// MessageTemplate holds reusable SMS/notification message templates with
// dynamic parameters (e.g. {name}, {balance}) that get filled when sending.
type MessageTemplate struct {
	TenantModel
	Title      string `gorm:"type:varchar(255);not null" json:"title"`
	Message    string `gorm:"type:text;not null" json:"message"`
	Parameters string `gorm:"type:text" json:"parameters"` // comma-separated parameter names
}

// TableName specifies the exact table name
func (MessageTemplate) TableName() string {
	return "message_templates"
}

// SharedFile stores metadata for files (e.g. drivers, the company application)
// uploaded by an admin and downloadable by other users of the same company.
// Kind distinguishes the category ("driver" or "application").
type SharedFile struct {
	TenantModel
	Kind         string `gorm:"type:varchar(50);not null;index" json:"kind"`
	OriginalName string `gorm:"type:varchar(255);not null" json:"originalName"`
	StoredName   string `gorm:"type:varchar(255);not null" json:"storedName"`
	Size         int64  `json:"size"`
	ContentType  string `gorm:"type:varchar(100)" json:"contentType"`
}
