package api

import (
	"net/http"

	"invoice-helper/desktop/internal/buyer"
)

// getBuyer 返回本单位抬头/税号基准。没配置过时返回两个空串，不算错误。
func (d *deps) getBuyer(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, d.buyer.Get())
}

// saveBuyer 保存基准并立刻让新设置对下一次列表查询生效。
//
// 不回滚内存里的台账基准：先落盘成功，再更新 ledger，保证内存与文件一致。
func (d *deps) saveBuyer(w http.ResponseWriter, r *http.Request) {
	profile := buyer.Profile{}
	if err := decodeJSONBody(r, &profile); err != nil {
		writeError(w, http.StatusBadRequest, "抬头设置参数错误: "+err.Error())
		return
	}

	// Store.Set 会去掉首尾空白，这里拿到的一定是清洗后的值
	if err := d.buyer.Set(profile); err != nil {
		writeError(w, http.StatusInternalServerError, "保存抬头设置失败: "+err.Error())
		return
	}
	d.ledger.SetBuyerProfile(d.buyer.Get())
	writeJSON(w, http.StatusOK, d.buyer.Get())
}
