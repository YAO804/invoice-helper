package api

import (
	"net/http"
	"strconv"
	"testing"

	"invoice-helper/desktop/internal/ledger"
)

func firstInvoiceFromLedger(t *testing.T, handler http.Handler) ledger.Invoice {
	t.Helper()
	rec := request(t, handler, http.MethodGet, "/api/invoices", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("列表状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	var list invoiceListResponse
	decodeJSON(t, rec, &list)
	if len(list.Items) == 0 {
		t.Fatal("台账里应有至少一条发票")
	}
	return list.Items[0]
}

func TestCreateAndUpdateInvoiceBuyerFields(t *testing.T) {
	handler, _ := newTestHandler(t)
	putBuyer(t, handler, "深圳市甲有限公司", "91440300MA5TEST001")

	// 手动新增：带买方两栏，首尾空白要去掉
	create := map[string]any{
		"number": "B1001", "code": "044031900111", "kind": "增值税电子普通发票",
		"issue_date": "2026-11-10", "total": "88.00",
		"buyer_name": " 深圳市甲有限公司 ", "buyer_tax_no": " 91440300MA5TEST001 ",
	}
	rec := request(t, handler, http.MethodPost, "/api/invoices/manual", jsonBody(t, create), "application/json")
	if rec.Code != http.StatusCreated {
		t.Fatalf("新增状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	item := firstInvoiceFromLedger(t, handler)
	if item.BuyerName != "深圳市甲有限公司" || item.BuyerTaxNo != "91440300MA5TEST001" || item.BuyerMismatch {
		t.Fatalf("新增后买方字段或比对结果不对: %+v", item)
	}

	// 补录改成别的抬头税号：去掉空白、按当前基准判不符
	update := map[string]any{
		"number": "B1001", "code": "044031900111", "kind": "增值税电子普通发票",
		"issue_date": "2026-11-10", "total": "88.00",
		"buyer_name": " 别的公司 ", "buyer_tax_no": " 91440300MA5TEST009 ",
	}
	rec = request(t, handler, http.MethodPut, "/api/invoices/"+strconv.Itoa(item.ID), jsonBody(t, update), "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("补录状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	item = firstInvoiceFromLedger(t, handler)
	if item.BuyerName != "别的公司" || item.BuyerTaxNo != "91440300MA5TEST009" || !item.BuyerMismatch {
		t.Fatalf("补录后买方字段或比对结果不对: %+v", item)
	}

	// 显式提交空串：表示用户要清空这两栏，不能再被旧值兜底
	update["buyer_name"] = ""
	update["buyer_tax_no"] = ""
	rec = request(t, handler, http.MethodPut, "/api/invoices/"+strconv.Itoa(item.ID), jsonBody(t, update), "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("清空补录状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	item = firstInvoiceFromLedger(t, handler)
	if item.BuyerName != "" || item.BuyerTaxNo != "" || item.BuyerMismatch {
		t.Fatalf("显式清空后买方字段应清掉: %+v", item)
	}
}
