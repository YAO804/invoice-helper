// Package buyer 保存「本单位抬头 + 税号」，用来判断收到的发票
// 购买方信息是否开对了。
//
// 配置存 data/buyer.json，跟台账放在一起，卸载/换机跟着数据目录走。
// 两项都留空表示不启用校验——没配置基准时不能给任何发票贴「不符」。
package buyer

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"
)

const fileName = "buyer.json"

// Profile 是本单位在发票上的购买方信息。
// Name 和 TaxNo 可以只填一个：填了哪个就只比哪个。
type Profile struct {
	Name  string `json:"name"`
	TaxNo string `json:"tax_no"`
}

// Configured 判断是否设置了校验基准。
func (p Profile) Configured() bool {
	return Normalize(p.Name) != "" || Normalize(p.TaxNo) != ""
}

// Store 读写 buyer.json。首次启动文件不存在时给空配置，不报错。
type Store struct {
	mu    sync.RWMutex
	path  string
	value Profile
}

// New 打开（或准备创建）配置文件。
func New(dataDir string) (*Store, error) {
	if strings.TrimSpace(dataDir) == "" {
		return nil, os.ErrInvalid
	}
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		return nil, err
	}

	s := &Store{path: filepath.Join(dataDir, fileName)}
	data, err := os.ReadFile(s.path)
	if err == nil {
		if err := json.Unmarshal(data, &s.value); err != nil {
			return nil, err
		}
		return s, nil
	}
	if !os.IsNotExist(err) {
		return nil, err
	}
	return s, nil
}

// Get 返回当前配置（副本，调用方随便改不影响存储）。
func (s *Store) Get() Profile {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.value
}

// Set 保存配置。会先去掉首尾空白再落盘；写文件走临时文件 + 重命名，
// 避免写到一半断电留下半个 JSON。
func (s *Store) Set(p Profile) error {
	p.Name = strings.TrimSpace(p.Name)
	p.TaxNo = strings.TrimSpace(p.TaxNo)

	s.mu.Lock()
	defer s.mu.Unlock()

	if err := writeFile(s.path, p); err != nil {
		return err
	}
	s.value = p
	return nil
}

func writeFile(path string, p Profile) error {
	data, err := json.MarshalIndent(p, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// Normalize 把全角/半角、空白、大小写这些「看着不一样其实是同一个」的差异抹平。
//
// 真实台账里复制来的抬头常带前后空格、全角括号；税号偶尔混进空格。
// 不归一化的话这些都会误报成「不符合」。
func Normalize(value string) string {
	var b strings.Builder
	for _, r := range value {
		if unicode.IsSpace(r) {
			continue
		}
		// 全角 ASCII 区（包括全角字母数字和全角括号）转半角
		if r >= 0xFF01 && r <= 0xFF5E {
			r -= 0xFEE0
		}
		b.WriteRune(unicode.ToUpper(r))
	}
	return b.String()
}

// Mismatch 判断一张发票的购买方信息是否与本单位基准不符。
//
// 三条规则，方向都是「宁可少报，不可误报」：
//  1. 没配置基准 → 不判（返回 false）。
//  2. 发票没带购买方信息（扫码收的票只有号码/金额/日期）→ 不判。
//     拿不到信息是「不知道」，不是「不符」。
//  3. 配置了哪一项、发票也带了哪一项，才对哪一项；对不上即不符。
func Mismatch(profile Profile, name string, taxNo string) bool {
	expectName := Normalize(profile.Name)
	expectTax := Normalize(profile.TaxNo)
	if expectName == "" && expectTax == "" {
		return false
	}

	gotName := Normalize(name)
	gotTax := Normalize(taxNo)
	if gotName == "" && gotTax == "" {
		return false
	}

	if expectName != "" && gotName != "" && gotName != expectName {
		return true
	}
	if expectTax != "" && gotTax != "" && gotTax != expectTax {
		return true
	}
	return false
}
