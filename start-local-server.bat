@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo 本地网页服务（勿关闭本窗口）
echo 在浏览器地址栏输入并打开（不要再用 file:/// 打开 HTML）：
echo   http://127.0.0.1:8765/news-china.html
echo   http://127.0.0.1:8765/index.html
echo.
echo 停止服务：在本窗口按 Ctrl+C
echo.
python -m http.server 8765
if errorlevel 1 (
  echo 若提示找不到 python，请安装 Python 或改用：py -3 -m http.server 8765
  pause
)
