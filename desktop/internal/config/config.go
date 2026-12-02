package config

import (
	"flag"
	"os"
	"path/filepath"
	"strconv"
)

const (
	defaultAddr       = ":8765"
	defaultDataDir    = "data"
	defaultKeepDays   = 30
	defaultBackupDays = 90
	defaultPIN        = "123456"
)

type Config struct {
	Addr           string
	DataDir        string
	KeepDays       int
	BackupKeepDays int
	PIN            string
	// OpenOnStart 决定启动后要不要把台账界面打开。
	// 默认要开：双击图标却只多了个托盘图标，用户会以为程序没起来。
	// 开机自启走 -background 关掉它，否则每次登录都弹一个网页。
	OpenOnStart bool
}

func Load() Config {
	addr := flag.String("addr", env("INVOICE_ADDR", defaultAddr), "监听地址，例如 :8765")
	dataDir := flag.String("data", env("INVOICE_DATA_DIR", defaultDataDir), "运行时数据目录")
	keepDays := flag.Int("keep-days", envInt("INVOICE_KEEP_DAYS", defaultKeepDays),
		"接收文件保留天数，超过后自动清理；0 表示不自动清理")
	backupDays := flag.Int("backup-keep-days", envInt("INVOICE_BACKUP_KEEP_DAYS", defaultBackupDays),
		"台账备份保留天数（最近 7 天全留，之后每天留一份）")
	pin := flag.String("pin", env("INVOICE_PIN", defaultPIN), "登录 PIN，首次启动写入数据目录，之后以数据目录为准")
	background := flag.Bool("background", false, "只在托盘后台运行，不自动打开界面（开机自启使用）")
	flag.Parse()

	// 数据目录一律转成绝对路径：开机自启的进程没有工作目录（CWD 在 system32），
	// 留着相对路径会让它到系统目录下面另开一份空台账，用户原来的票就"消失"了。
	dataDirPath := filepath.Clean(fallback(*dataDir, defaultDataDir))
	if abs, err := filepath.Abs(dataDirPath); err == nil {
		dataDirPath = abs
	}

	return Config{
		Addr:           fallback(*addr, defaultAddr),
		DataDir:        dataDirPath,
		KeepDays:       *keepDays,
		BackupKeepDays: *backupDays,
		PIN:            fallback(*pin, defaultPIN),
		OpenOnStart:    !*background,
	}
}

func env(key string, fallbackValue string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallbackValue
}

func envInt(key string, fallbackValue int) int {
	value := os.Getenv(key)
	if value == "" {
		return fallbackValue
	}
	number, err := strconv.Atoi(value)
	if err != nil {
		return fallbackValue
	}
	return number
}

func fallback(value string, fallbackValue string) string {
	if value == "" {
		return fallbackValue
	}
	return value
}
