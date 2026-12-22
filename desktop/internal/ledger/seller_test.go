package ledger

import (
	"strings"
	"testing"
)

func TestCSVRoundTripSellerFields(t *testing.T) {
	list := []Invoice{{
		Number: "N100", Kind: "数电票", IssueDate: "2026-12-22", Total: "10.00",
		BuyerName: "买方公司", BuyerTaxNo: "91440300MA5TEST001",
		SellerName: "卖方公司", SellerTaxNo: "91510100594693114G",
	}}
	content, err := writeCSV(list)
	if err != nil {
		t.Fatal(err)
	}
	for _, header := range []string{"买方名称", "买方税号", "销方名称", "销方税号"} {
		if !strings.Contains(string(content), header) {
			t.Fatalf("导出缺少列 %s: %s", header, content)
		}
	}
	got, err := parseCSV(content)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].BuyerName != "买方公司" || got[0].BuyerTaxNo != "91440300MA5TEST001" ||
		got[0].SellerName != "卖方公司" || got[0].SellerTaxNo != "91510100594693114G" {
		t.Fatalf("买卖方字段往返丢失: %+v", got)
	}
}

func TestLegacySellerColumnsAreRead(t *testing.T) {
	legacy := "发票号码,发票代码,票种,开票日期,销方名称,销方税号,买方名称,买方税号,价税合计,税率\n" +
		"N101,,普通发票,2026-08-03,丙公司,91510100594693114G,丁公司,91330211255994457P,56.50,13%\n"
	got, err := parseCSV([]byte(legacy))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].SellerName != "丙公司" || got[0].SellerTaxNo != "91510100594693114G" ||
		got[0].BuyerName != "丁公司" || got[0].BuyerTaxNo != "91330211255994457P" {
		t.Fatalf("旧版含销方两列的 CSV 应能读出售卖方: %+v", got)
	}
}

func TestUpdatePreservesSellerFieldsUnlessExplicit(t *testing.T) {
	store, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	created, err := store.Create(Invoice{
		Number: "N102", Kind: "数电票", IssueDate: "2026-12-22", Total: "10.00",
		SellerName: "卖方公司", SellerTaxNo: "91510100594693114G",
	})
	if err != nil {
		t.Fatal(err)
	}

	// 未显式提交卖方两栏：沿用旧值，不被整条覆盖抹掉
	updated, ok, err := store.Update(created.ID, Invoice{
		Number: "N102", Kind: "数电票", IssueDate: "2026-12-22", Total: "10.00", Reimburser: "张三",
	})
	if err != nil || !ok {
		t.Fatalf("补录失败: ok=%v err=%v", ok, err)
	}
	if updated.SellerName != "卖方公司" || updated.SellerTaxNo != "91510100594693114G" {
		t.Fatalf("未提交卖方字段应沿用旧值: %+v", updated)
	}

	// 显式提交空串：用户要清空
	updated, ok, err = store.Update(created.ID, Invoice{
		Number: "N102", Kind: "数电票", IssueDate: "2026-12-22", Total: "10.00", Reimburser: "张三",
	}, UpdateOption{SellerName: true, SellerTaxNo: true})
	if err != nil || !ok {
		t.Fatalf("清空补录失败: ok=%v err=%v", ok, err)
	}
	if updated.SellerName != "" || updated.SellerTaxNo != "" {
		t.Fatalf("显式空串应清空卖方字段: %+v", updated)
	}
}
