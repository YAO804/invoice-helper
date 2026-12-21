package ledger

import "testing"

func TestUpdateInvoice(t *testing.T) {
	store := newTestLedger(t)
	if _, _, err := store.AddInvoices(sampleInvoices()); err != nil {
		t.Fatal(err)
	}

	input := sampleInvoices()[0]
	input.Reimburser = "王五补录"
	updated, ok, err := store.Update(1, input)
	if err != nil || !ok || updated.Reimburser != "王五补录" {
		t.Fatalf("补录结果错误: %+v ok=%v err=%v", updated, ok, err)
	}

	all, err := store.All()
	if err != nil || len(all) != 2 {
		t.Fatalf("读取台账错误: %d %v", len(all), err)
	}
	if all[0].Reimburser != "王五补录" || all[0].Batch != "B001" || all[0].CreatedAt == "" {
		t.Fatalf("补录未正确保留批次与时间: %+v", all[0])
	}
}

func TestUpdateMissingInvoice(t *testing.T) {
	store := newTestLedger(t)
	_, ok, err := store.Update(99, sampleInvoices()[0])
	if err != nil || ok {
		t.Fatalf("不存在的发票应返回未找到: ok=%v err=%v", ok, err)
	}
}

func TestUpdateBuyerFieldsExplicitVsOmitted(t *testing.T) {
	store := newTestLedger(t)
	invoices := sampleInvoices()
	invoices[0].BuyerName = "旧抬头"
	invoices[0].BuyerTaxNo = "OLDTAX001"
	if _, _, err := store.AddInvoices(invoices[:1]); err != nil {
		t.Fatal(err)
	}

	// 不带选项且字段为空：沿用旧值
	input := invoices[0]
	input.BuyerName = ""
	input.BuyerTaxNo = ""
	updated, _, _ := store.Update(1, input)
	if updated.BuyerName != "旧抬头" || updated.BuyerTaxNo != "OLDTAX001" {
		t.Fatalf("默认应沿用旧买方字段: %+v", updated)
	}

	// 只标记抬头一栏：另一栏为空时仍沿用旧值
	input.BuyerName = "新抬头"
	input.BuyerTaxNo = ""
	updated, _, _ = store.Update(1, input, UpdateOption{BuyerName: true})
	if updated.BuyerName != "新抬头" || updated.BuyerTaxNo != "OLDTAX001" {
		t.Fatalf("按栏位区分清空与沿用: %+v", updated)
	}

	// 显式提交空串：清空
	input.BuyerName = ""
	input.BuyerTaxNo = ""
	updated, _, _ = store.Update(1, input, UpdateOption{BuyerName: true, BuyerTaxNo: true})
	if updated.BuyerName != "" || updated.BuyerTaxNo != "" {
		t.Fatalf("显式清空应生效: %+v", updated)
	}
}
