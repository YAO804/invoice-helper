package api

import (
	"net/http"
	"strconv"
	"strings"

	"invoice-helper/desktop/internal/ledger"
)

// invoiceUpdateRequest 在 ledger.Invoice 之外用指针接住买卖方四栏，
// 用来区分「请求里没带这个字段」和「显式提交了空串」：
// 前者沿用台账里的旧值（缓存了旧网页的浏览器不会把 XML/OCR 带来的信息抹掉），
// 后者表示用户在补录弹窗里清空了该栏。
type invoiceUpdateRequest struct {
	ledger.Invoice
	BuyerName   *string `json:"buyer_name"`
	BuyerTaxNo  *string `json:"buyer_tax_no"`
	SellerName  *string `json:"seller_name"`
	SellerTaxNo *string `json:"seller_tax_no"`
}

func (d *deps) updateInvoice(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil || id < 1 {
		writeError(w, http.StatusBadRequest, "发票 ID 无效")
		return
	}

	request := invoiceUpdateRequest{}
	if err := decodeJSONBody(r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "补录参数错误: "+err.Error())
		return
	}
	input := request.Invoice
	opts := ledger.UpdateOption{}
	if request.BuyerName != nil {
		input.BuyerName = strings.TrimSpace(*request.BuyerName)
		opts.BuyerName = true
	}
	if request.BuyerTaxNo != nil {
		input.BuyerTaxNo = strings.TrimSpace(*request.BuyerTaxNo)
		opts.BuyerTaxNo = true
	}
	if request.SellerName != nil {
		input.SellerName = strings.TrimSpace(*request.SellerName)
		opts.SellerName = true
	}
	if request.SellerTaxNo != nil {
		input.SellerTaxNo = strings.TrimSpace(*request.SellerTaxNo)
		opts.SellerTaxNo = true
	}
	if input.Number == "" {
		writeError(w, http.StatusBadRequest, "发票号码不能为空")
		return
	}
	// 补录也可能改日期，走同一套归一化，免得又混进 2024/10/28 这种写法
	input.IssueDate = ledger.NormalizeIssueDate(input.IssueDate)

	updated, ok, err := d.ledger.Update(id, input, opts)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "补录失败: "+err.Error())
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "没有这张发票")
		return
	}

	_ = d.registry.MarkEvent("import", "补录发票 "+input.Number, "", 0)
	writeJSON(w, http.StatusOK, map[string]any{
		"updated":        true,
		"invoice":        updated,
		"number_warning": ledger.NumberWarning(updated),
	})
}
