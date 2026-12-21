package buyer

import "testing"

func TestStoreDefaultsEmptyAndPersists(t *testing.T) {
	dir := t.TempDir()

	store, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}
	if store.Get().Configured() {
		t.Fatalf("新目录不该有配置: %+v", store.Get())
	}

	want := Profile{Name: "  宁波示例科技有限公司  ", TaxNo: " 91330200MA2ABCDE1X "}
	if err := store.Set(want); err != nil {
		t.Fatal(err)
	}

	reopened, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}
	got := reopened.Get()
	if got.Name != "宁波示例科技有限公司" || got.TaxNo != "91330200MA2ABCDE1X" {
		t.Fatalf("配置没落盘或没去空白: %+v", got)
	}
}

func TestNormalizeIgnoresWidthSpaceAndCase(t *testing.T) {
	if Normalize("　宁波 示例（科技）有限公司 ") != Normalize("宁波示例(科技)有限公司") {
		t.Fatalf("全角括号/空格应视为相同: %q vs %q",
			Normalize("　宁波 示例（科技）有限公司 "), Normalize("宁波示例(科技)有限公司"))
	}
	if Normalize("91330200ma2abcde1x") != Normalize("91330200 MA2ABCDE1X") {
		t.Fatalf("税号大小写和空格应视为相同")
	}
}

func TestMismatchRules(t *testing.T) {
	profile := Profile{Name: "宁波示例科技有限公司", TaxNo: "91330200MA2ABCDE1X"}

	cases := []struct {
		name  string
		prof  Profile
		iname string
		taxNo string
		want  bool
	}{
		{"未配置基准不判", Profile{}, "别的公司", "111", false},
		{"票上没购买方信息不判", profile, "", "", false},
		{"名称和税号都对上", profile, "宁波示例科技有限公司", "91330200MA2ABCDE1X", false},
		{"带空格和全角差异仍算对上", profile, " 宁波示例科技有限公司 ", "91330200ma2abcde1x", false},
		{"抬头不对", profile, "宁波别的公司", "91330200MA2ABCDE1X", true},
		{"税号不对", profile, "宁波示例科技有限公司", "91330200MA2ABCDE2X", true},
		{"只配置名称就只看名称", Profile{Name: "宁波示例科技有限公司"}, "别的公司", "", true},
		{"只配置税号就只看税号", Profile{TaxNo: "91330200MA2ABCDE1X"}, "别的公司", "91330200MA2ABCDE2X", true},
		{"个人抬头没税号：名称已对不上", profile, "姚未正（个人）", "", true},
		{"票上只有税号且对不上", profile, "", "91330200MA2ABCDE2X", true},
		{"票上只有税号且对上", profile, "", "91330200MA2ABCDE1X", false},
	}

	for _, c := range cases {
		got := Mismatch(c.prof, c.iname, c.taxNo)
		if got != c.want {
			t.Fatalf("%s: Mismatch(%+v, %q, %q) = %v, 期望 %v", c.name, c.prof, c.iname, c.taxNo, got, c.want)
		}
	}
}
