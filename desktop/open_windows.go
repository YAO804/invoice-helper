//go:build windows

package main

import "os/exec"

// openURL 交给系统默认浏览器。
// 不自己去找 Chrome/Edge 的路径：默认程序、企业策略、便携版浏览器都归 shell 管。
func openURL(url string) {
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

// openFolder 在资源管理器里打开目录。
func openFolder(path string) {
	_ = exec.Command("explorer", path).Start()
}
