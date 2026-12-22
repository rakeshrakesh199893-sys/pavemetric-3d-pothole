Write-Host "Starting PaveMetric 3D — Road Pothole Detection & Area Measurement..." -ForegroundColor Amber 2>$null
if (-not $?) { Write-Host "Starting PaveMetric 3D — Road Pothole Detection & Area Measurement..." -ForegroundColor Yellow }
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location (Join-Path $root "backend")
Write-Host "3D Website + Mobile PWA + REST API: http://127.0.0.1:8020" -ForegroundColor Cyan
Write-Host "API Docs (Swagger):                 http://127.0.0.1:8020/docs" -ForegroundColor Cyan
Write-Host "Optional Streamlit prototype:       streamlit run ..\streamlit_app.py" -ForegroundColor Green
python -m uvicorn main:app --host 127.0.0.1 --port 8020
