package ledger

func (s *Store) Update(id int, input Invoice) (Invoice, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	list, err := s.load()
	if err != nil {
		return Invoice{}, false, err
	}
	if id < 1 || id > len(list) {
		return Invoice{}, false, nil
	}

	input.ID = id
	input.Batch = list[id-1].Batch
	input.CreatedAt = list[id-1].CreatedAt
	// 补录表单里没有购买方信息，整体覆盖会把 XML 带来的抬头/税号抹掉。
	// 原记录有就保留，调用方显式传了新值则以新值为准。
	input.BuyerName = fallback(input.BuyerName, list[id-1].BuyerName)
	input.BuyerTaxNo = fallback(input.BuyerTaxNo, list[id-1].BuyerTaxNo)
	list[id-1] = input

	if err := s.save(list); err != nil {
		return Invoice{}, false, err
	}
	return input, true, nil
}
