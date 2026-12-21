package api

import (
	"net/http"
	"strconv"
	"strings"
	"testing"

	"invoice-helper/desktop/internal/ledger"
)

func TestBuyerSettingsAPI(t *testing.T) {
	root := t.TempDir()
	handler, _ := buildHandler(t, root)

	// 没配置过时返回空配置，不是错误
	rec := request(t, handler, http.MethodGet, "/api/buyer", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("读取状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	var profile struct {
		Name  string `json:"name"`
		TaxNo string `json:"tax_no"`
	}
	decodeJSON(t, rec, &profile)
	if profile.Name != "" || profile.TaxNo != "" {
		t.Fatalf("初始配置应为空: %+v", profile)
	}

	// 保存时会去掉首尾空白
	payload := map[string]any{"name": " 深圳市甲有限公司 ", "tax_no": " 91440300MA5TEST001 "}
	rec = request(t, handler, http.MethodPut, "/api/buyer", jsonBody(t, payload), "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("保存状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	profile = struct {
		Name  string `json:"name"`
		TaxNo string `json:"tax_no"`
	}{}
	decodeJSON(t, rec, &profile)
	if profile.Name != "深圳市甲有限公司" || profile.TaxNo != "91440300MA5TEST001" {
		t.Fatalf("保存后返回值未去空白: %+v", profile)
	}

	// 重新起一个 handler 模拟重启：配置要落盘
	handler2, _ := buildHandler(t, root)
	rec = request(t, handler2, http.MethodGet, "/api/buyer", nil, "")
	profile = struct {
		Name  string `json:"name"`
		TaxNo string `json:"tax_no"`
	}{}
	decodeJSON(t, rec, &profile)
	if profile.Name != "深圳市甲有限公司" || profile.TaxNo != "91440300MA5TEST001" {
		t.Fatalf("重启后配置丢失: %+v", profile)
	}

	// 参数不合法返回 400
	rec = request(t, handler, http.MethodPut, "/api/buyer", jsonBody(t, "not object"), "application/json")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("非法参数应返回 400，实际 %d", rec.Code)
	}
}

func receiveForBuyerTest(t *testing.T, handler http.Handler, invoices []map[string]any) {
	t.Helper()
	payload := map[string]any{"device_id": "phone-buyer", "invoices": invoices}
	rec := request(t, handler, http.MethodPost, "/api/invoices", jsonBody(t, payload), "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("接收发票失败: %d, body=%s", rec.Code, rec.Body.String())
	}
}

func buyerMismatchByNumber(t *testing.T, handler http.Handler, query string) map[string]bool {
	t.Helper()
	rec := request(t, handler, http.MethodGet, "/api/invoices"+query, nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("列表状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}
	var list invoiceListResponse
	decodeJSON(t, rec, &list)
	result := map[string]bool{}
	for _, item := range list.Items {
		result[item.Number] = item.BuyerMismatch
	}
	return result
}

func putBuyer(t *testing.T, handler http.Handler, name string, taxNo string) {
	t.Helper()
	rec := request(t, handler, http.MethodPut, "/api/buyer", jsonBody(t, map[string]any{
		"name": name, "tax_no": taxNo,
	}), "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("保存抬头失败: %d, body=%s", rec.Code, rec.Body.String())
	}
}

func TestBuyerMismatchFlagAndFilter(t *testing.T) {
	handler, _ := newTestHandler(t)
	putBuyer(t, handler, "深圳市甲有限公司", "91440300MA5TEST001")

	receiveForBuyerTest(t, handler, []map[string]any{
		{"number": "M1", "total": "10.00", "buyer_name": "深圳市甲有限公司", "buyer_tax_no": "91440300MA5TEST001"},
		{"number": "M2", "total": "20.00", "buyer_name": "别的公司", "buyer_tax_no": "91440300MA5TEST001"},
		{"number": "M3", "total": "30.00", "buyer_name": "深圳市甲有限公司", "buyer_tax_no": "91440300MA5TEST002"},
		{"number": "M4", "total": "40.00"},
	})

	flags := buyerMismatchByNumber(t, handler, "")
	want := map[string]bool{"M1": false, "M2": true, "M3": true, "M4": false}
	for number, expected := range want {
		if flags[number] != expected {
			t.Fatalf("%s 的抬头不符标应为 %v，实际 %v（全部：%+v）", number, expected, flags[number], flags)
		}
	}

	// 只筛出两张不符的
	rec := request(t, handler, http.MethodGet, "/api/invoices?only_buyer_mismatch=1", nil, "")
	var list invoiceListResponse
	decodeJSON(t, rec, &list)
	if list.Total != 2 {
		t.Fatalf("仅看抬头不符应筛出 2 张，实际 %d", list.Total)
	}
	seen := map[string]bool{}
	for _, item := range list.Items {
		seen[item.Number] = true
		if !item.BuyerMismatch {
			t.Fatalf("筛出的 %s 不应带不符标", item.Number)
		}
	}
	if !seen["M2"] || !seen["M3"] {
		t.Fatalf("筛出的发票应包含 M2、M3，实际 %+v", seen)
	}

	// 改基准后历史票结论实时变化：只填抬头，就只比抬头
	putBuyer(t, handler, "别的公司", "")
	flags = buyerMismatchByNumber(t, handler, "")
	if !flags["M1"] || flags["M2"] || !flags["M3"] {
		t.Fatalf("改抬头后标结论不对: %+v", flags)
	}

	// 清空基准等于关闭校验
	putBuyer(t, handler, "", "")
	flags = buyerMismatchByNumber(t, handler, "")
	for number, mismatch := range flags {
		if mismatch {
			t.Fatalf("关闭校验后 %s 不应再标不符: %+v", number, flags)
		}
	}
}

func TestUpdateInvoiceKeepsBuyerFields(t *testing.T) {
	handler, _ := newTestHandler(t)
	putBuyer(t, handler, "深圳市甲有限公司", "91440300MA5TEST001")
	receiveForBuyerTest(t, handler, []map[string]any{
		{"number": "M10", "total": "50.00", "buyer_name": "深圳市甲有限公司", "buyer_tax_no": "91440300MA5TEST001"},
	})

	rec := request(t, handler, http.MethodGet, "/api/invoices", nil, "")
	var list invoiceListResponse
	decodeJSON(t, rec, &list)
	if len(list.Items) != 1 {
		t.Fatalf("列表数量错误: %+v", list.Items)
	}
	id := list.Items[0].ID

	// 补录只传普通字段：买方字段不能被抹掉
	update := map[string]any{"number": "M10", "reimburser": "张三", "total": "50.00"}
	rec = request(t, handler, http.MethodPut, "/api/invoices/"+strconv.Itoa(id), jsonBody(t, update), "application/json")
	if rec.Code != http.StatusOK {
		t.Fatalf("补录状态码错误: %d, body=%s", rec.Code, rec.Body.String())
	}

	rec = request(t, handler, http.MethodGet, "/api/invoices", nil, "")
	list = invoiceListResponse{}
	decodeJSON(t, rec, &list)
	item := list.Items[0]
	if item.BuyerName != "深圳市甲有限公司" || item.BuyerTaxNo != "91440300MA5TEST001" {
		t.Fatalf("补录后买方字段丢失: %+v", item)
	}
	if item.Reimburser != "张三" || item.BuyerMismatch {
		t.Fatalf("补录后状态不对: %+v", item)
	}

	// 基准换成别家，同一张票立刻标不符
	putBuyer(t, handler, "别的公司", "91440300MA5TEST009")
	rec = request(t, handler, http.MethodGet, "/api/invoices", nil, "")
	list = invoiceListResponse{}
	decodeJSON(t, rec, &list)
	if !list.Items[0].BuyerMismatch {
		t.Fatal("改基准后历史票应重新标为抬头不符")
	}

	// 导出 CSV 也带上买方两列
	rec = request(t, handler, http.MethodGet, "/api/invoices/export", nil, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("导出状态码错误: %d", rec.Code)
	}
	body := rec.Body.String()
	for _, header := range ledger.Headers[8:] {
		if !strings.Contains(body, header) {
			t.Fatalf("导出缺少列 %s", header)
		}
	}
}
