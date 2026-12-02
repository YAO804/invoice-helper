//go:build windows

package main

import (
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/energye/systray"
)

// runTray 把进程挂到右下角托盘，阻塞到用户选「退出」。
//
// 必须由 main goroutine 调用：内部要跑 Windows 消息循环，
// 换到别的 goroutine 上会收不到托盘消息（图标出现但点不动）。
func runTray(a *app) {
	systray.Run(
		func() { onTrayReady(a) },
		func() { log.Print("托盘已关闭") },
	)
}

func onTrayReady(a *app) {
	systray.SetIcon(trayIcon)
	systray.SetTooltip("攒票小匣 · 电脑端")

	// 左键直接开界面、右键才出菜单，这是 Windows 托盘应用的通行习惯；
	// 用 getlantern 那版做不到——它把左右键都接到了菜单上。
	pageURL := a.consoleURL()
	systray.SetOnClick(func(systray.IMenu) {
		log.Printf("托盘左键点击，打开 %s", pageURL)
		openURL(pageURL)
	})

	open := systray.AddMenuItem("打开台账界面", "在浏览器里打开 "+pageURL)
	open.Click(func() { openURL(pageURL) })

	if url := a.phoneURL(); url != "" {
		systray.AddMenuItem("手机连 "+url, "把这个地址填到小程序设置里").Disable()
	}
	systray.AddSeparator()

	dataDir := systray.AddMenuItem("打开数据目录", a.cfg.DataDir)
	dataDir.Click(func() { openFolder(a.cfg.DataDir) })

	autostart := systray.AddMenuItemCheckbox("开机自动启动", "登录 Windows 后自动在后台跑", autostartEnabled())
	autostart.Click(func() { toggleAutostart(a, autostart) })

	systray.AddSeparator()

	quit := systray.AddMenuItem("退出", "停止服务，手机将连不上这台电脑")
	quit.Click(systray.Quit)

	go watchQuitSignal(a.cfg.DataDir, systray.Quit)

	// 只在看不见界面的启动方式下提醒。手动双击时浏览器已经打开了，
	// 再弹一个"我在右下角"的框属于添乱。
	if !a.cfg.OpenOnStart {
		hintTrayOnce(a.cfg.DataDir)
	}
}

func toggleAutostart(a *app, item *systray.MenuItem) {
	if item.Checked() {
		if err := disableAutostart(); err != nil {
			notifyUser("关闭开机自启失败：\n\n" + err.Error())
			return
		}
		item.Uncheck()
		return
	}
	if err := enableAutostart(a.cfg.DataDir); err != nil {
		notifyUser("设置开机自启失败：\n\n" + err.Error())
		return
	}
	item.Check()
}

// hintTrayOnce 只在第一次以后台方式启动时说一句：Windows 默认把新图标收进
// 「显示隐藏的图标」里，不提醒的话用户根本不知道程序跑起来了，
// 会反复双击 exe（然后被单实例逻辑挡住，看起来像"打不开"）。
func hintTrayOnce(dataDir string) {
	marker := filepath.Join(dataDir, ".tray-hint")
	if _, err := os.Stat(marker); err == nil {
		return
	}
	_ = os.WriteFile(marker, []byte(time.Now().Format(time.RFC3339)), 0o644)

	time.AfterFunc(2*time.Second, func() {
		notifyUser("攒票小匣已在右下角托盘运行。\n\n" +
			"· 左键点图标直接打开界面，右键出菜单\n" +
			"· 关掉浏览器页面不会停止服务\n" +
			"· 手机要连电脑时，这个程序必须一直开着")
	})
}
