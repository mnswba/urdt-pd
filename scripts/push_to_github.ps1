# PowerShell script: Push URDT-PD repository to git@github.com:mnswba/urdt-pd.git
$ErrorActionPreference = "Stop"

git init
git branch -M main
git add .
git commit -m "feat(urdt-pd): initial 8-department veteran engineering skills, handbooks, MCP server, verifiers & evals"
git remote remove origin 2>$null
git remote add origin git@github.com:mnswba/urdt-pd.git
git push -u origin main
Write-Host "Successfully pushed urdt-pd to git@github.com:mnswba/urdt-pd.git" -ForegroundColor Green
