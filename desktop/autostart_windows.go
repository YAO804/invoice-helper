//go:build windows

package main

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/windows/registry"
)

const (
	autostartKey  = `Software\Microsoft\Windows\CurrentVersion\Run`
	autostartName = "攒票小匣"
)

// autostartCommand 拼出「开机拉起的完整命令行」。
//
// 必须带绝对数据目录：Run 键启动的进程没有工作目录（CWD 是 system32），
// 只写相对路径会让它在系统目录下面另起一份空台账，用户原来的票全"消失"。
//
// 还要带 -background：登录时自动起来就弹一个网页，比不启动还烦人。
func autostartCommand(dataDir string) (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if exe, err = filepath.Abs(exe); err != nil {
		return "", err
	}
	return `"` + exe + `" -data "` + dataDir + `" -background`, nil
}

func enableAutostart(dataDir string) error {
	command, err := autostartCommand(dataDir)
	if err != nil {
		return err
	}

	key, _, err := registry.CreateKey(registry.CURRENT_USER, autostartKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	return key.SetStringValue(autostartName, command)
}

func disableAutostart() error {
	key, err := registry.OpenKey(registry.CURRENT_USER, autostartKey, registry.SET_VALUE)
	if err != nil {
		// 键不存在就等于没设置过，不算失败。
		return nil
	}
	defer key.Close()

	if err := key.DeleteValue(autostartName); err != nil && !errors.Is(err, syscall.ERROR_FILE_NOT_FOUND) {
		return err
	}
	return nil
}

func autostartEnabled() bool {
	key, err := registry.OpenKey(registry.CURRENT_USER, autostartKey, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer key.Close()

	_, _, err = key.GetStringValue(autostartName)
	return err == nil
}
