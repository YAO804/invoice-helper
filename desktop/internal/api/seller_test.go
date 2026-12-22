package api

import (
	"net/http"
	"strconv"
	"testing"
)

func TestCreateAndUpdateInvoiceSellerFields(t *testing.T) {
	handler, _ := newTestHandler(t)

	create := map[string]any{
		"number": "S1001", "code": "044031900111", "kind": "数电票",
		"issue_date": "2026-12-22", "total": "726.00",
		"seller_name": " 成都亿佰特电子科技有限公司 ", "seller_tax_no": " 91510100594693114G ",
	}
	rec := request(t, handler, http.MethodPost, "/api/invoices/manual", jsonBody(t, create), "application/json")
	if rec.Code != http.StatusCreated {
		t.Fatalf("新增状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	item := firstInvoiceFromLedger(t, handler)
	if item.SellerName != "成都亿佰特电子科技有限公司" || item.SellerTaxNo != "91510100594693114G" {
		t.Fatalf("新增后销售方字段不对: %+v", item)
	}

	// 补录没带卖方字段：沿用旧值，不能被整条覆盖抹掉
	update := map[string]any{
		"number": "S1001", "code": "044031900111", "kind": "数电票",
		"issue_date": "2026-12-22", "total": "726.00", "reimburser": "张三",
	}
	rec = request(t, handler, http.MethodPut, "/api/invoices/"+strconv.Itoa(item.ID), jsonBody(t, update), "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("补录状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	item = firstInvoiceFromLedger(t, handler)
	if item.SellerName != "成都亿佰特电子科技有限公司" || item.SellerTaxNo != "91510100594693114G" {
		t.Fatalf("补录未带卖方字段应沿用旧值: %+v", item)
	}

	// 显式提交空串：清空
	update["seller_name"] = "  "
	update["seller_tax_no"] = ""
	rec = request(t, handler, http.MethodPut, "/api/invoices/"+strconv.Itoa(item.ID), jsonBody(t, update), "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("清空补录状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	item = firstInvoiceFromLedger(t, handler)
	if item.SellerName != "" || item.SellerTaxNo != "" {
		t.Fatalf("显式空串应清空卖方字段: %+v", item)
	}
}
