package ledger

const FileName = "invoices.csv"

var Headers = []string{
	"发票号码", "发票代码", "票种", "开票日期", "价税合计",
	"报销人", "录入批次", "录入时间", "买方名称", "买方税号",
	"销方名称", "销方税号",
}

type Invoice struct {
	ID         int    `json:"id"`
	Number     string `json:"number"`
	Code       string `json:"code"`
	Kind       string `json:"kind"`
	IssueDate  string `json:"issue_date"`
	Total      string `json:"total"`
	Reimburser string `json:"reimburser"`
	Batch      string `json:"batch"`
	CreatedAt  string `json:"created_at"`
	// BuyerName / BuyerTaxNo 是购买方名称与税号，SellerName / SellerTaxNo 是销售方名称与税号。
	// 扫码二维码明文没有这两组信息；XML 导入、拍照 OCR 和手动补录能带出来。
	// 为空表示「不知道」，不等于「不符」。
	BuyerName     string `json:"buyer_name"`
	BuyerTaxNo    string `json:"buyer_tax_no"`
	SellerName    string `json:"seller_name"`
	SellerTaxNo   string `json:"seller_tax_no"`
	BuyerMismatch bool   `json:"buyer_mismatch"`
	NeedFill      bool   `json:"need_fill"`
	Duplicate     bool   `json:"duplicate"`
}

// DuplicateGroup 按 identityKey 聚合：同号码不同代码的老票是两张不同的票，
// 所以组里除了号码还要带代码，页面才能把它们区分开。
type DuplicateGroup struct {
	Number string    `json:"number"`
	Code   string    `json:"code"`
	Items  []Invoice `json:"items"`
}

// InvoiceKey 是判重时客户端提交的最小身份信息。
type InvoiceKey struct {
	Number string `json:"number"`
	Code   string `json:"code"`
}
