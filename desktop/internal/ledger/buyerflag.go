package ledger

import "invoice-helper/desktop/internal/buyer"

// SetBuyerProfile 注入「本单位抬头 + 税号」基准。
//
// 由 API 层在启动时和用户保存设置后调用；台账本身不读配置文件，
// 免得测试和其它调用方被 data 目录里的状态牵着走。
func (s *Store) SetBuyerProfile(profile buyer.Profile) {
	s.buyerProfile.Store(profile)
}

// BuyerProfile 返回当前基准；从没设置过时是空配置（= 不启用校验）。
func (s *Store) BuyerProfile() buyer.Profile {
	value := s.buyerProfile.Load()
	if value == nil {
		return buyer.Profile{}
	}
	return value.(buyer.Profile)
}

// markBuyerMismatch 给每张票打「购买方信息与本单位不符」的标。
//
// 是否该标由 buyer.Mismatch 决定：没有基准、或票上没有买方信息时都不标。
// 标记不落库，每次读出时算——用户改了基准，历史票的结论跟着改才对。
func markBuyerMismatch(list []Invoice, profile buyer.Profile) []Invoice {
	for i := range list {
		list[i].BuyerMismatch = buyer.Mismatch(profile, list[i].BuyerName, list[i].BuyerTaxNo)
	}
	return list
}
