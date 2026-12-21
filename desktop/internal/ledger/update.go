package ledger

// UpdateOption 说明本次更新中调用方显式提交了哪些字段。
//
// 补录表单历史上没有购买方两栏，整条覆盖会把 XML 导入带来的抬头/税号抹掉，
// 所以零值默认「空串沿用旧值」。现在网页表单会明确提交这两栏，
// 对应标记置 true 时以本次提交为准——空串表示用户要清空。
type UpdateOption struct {
	BuyerName  bool
	BuyerTaxNo bool
}

func (s *Store) Update(id int, input Invoice, options ...UpdateOption) (Invoice, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	list, err := s.load()
	if err != nil {
		return Invoice{}, false, err
	}
	if id < 1 || id > len(list) {
		return Invoice{}, false, nil
	}

	old := list[id-1]
	opt := UpdateOption{}
	if len(options) > 0 {
		opt = options[0]
	}
	input.ID = id
	input.Batch = old.Batch
	input.CreatedAt = old.CreatedAt
	if !opt.BuyerName {
		input.BuyerName = fallback(input.BuyerName, old.BuyerName)
	}
	if !opt.BuyerTaxNo {
		input.BuyerTaxNo = fallback(input.BuyerTaxNo, old.BuyerTaxNo)
	}
	list[id-1] = input

	if err := s.save(list); err != nil {
		return Invoice{}, false, err
	}
	return input, true, nil
}
