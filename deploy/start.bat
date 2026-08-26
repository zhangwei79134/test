@echo off
chcp 65001 >nul
echo ================================================
echo   装修工作台 - 服务器启动脚本
echo   端口: 8080 (如需修改请编辑本文件)
echo ================================================
echo.
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [错误] 未检测到 Node.js，请先安装: https://nodejs.org/zh-cn/download
  echo 安装 LTS 版本后，重新双击本脚本。
  pause
  exit /b 1
)
node --version
echo.
echo 正在启动服务... (按 Ctrl+C 停止)
echo 访问地址: http://127.0.0.1:8080
echo 局域网访问: http://<本机IP>:8080
echo.
node server.js 8080
pause
