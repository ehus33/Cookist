[CmdletBinding()]
param(
    [switch] $SkipCandidateImages
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$failures = [System.Collections.Generic.List[string]]::new()
$passes = [System.Collections.Generic.List[string]]::new()

function Add-Pass([string] $message) {
    $passes.Add($message)
}

function Add-Failure([string] $message) {
    $failures.Add($message)
}

function Invoke-Checked([string] $label, [scriptblock] $command) {
    Write-Host "`n== $label ==" -ForegroundColor Cyan
    try {
        & $command
        if ($LASTEXITCODE -ne 0) {
            Add-Failure "$label exited with code $LASTEXITCODE"
        } else {
            Add-Pass $label
        }
    } catch {
        Add-Failure "$label failed: $($_.Exception.Message)"
    }
}

foreach ($path in @(
    '.github/workflows/ci.yml',
    '.github/workflows/candidate.yml',
    '.github/workflows/staging.yml',
    'deploy/production/build-candidate.sh',
    'deploy/production/test-waitlist-rollback.sh',
    'deploy/observability/main.tf',
    'deploy/observability/observability.tftest.hcl',
    'apps/web/src/features/legal/LegalFooter.tsx',
    'services/core/cognito/pre-sign-up.mjs'
)) {
    if (-not (Test-Path (Join-Path $root $path))) {
        Add-Failure "Missing required release file: $path"
    }
}
if ($failures.Count -eq 0) {
    Add-Pass 'Required release files'
}

Invoke-Checked 'Frontend tests' {
    yarn test
}
Invoke-Checked 'Frontend production build' {
    yarn build
}
Invoke-Checked 'Gateway tests' {
    Push-Location 'services/gateway'
    try { go test ./... } finally { Pop-Location }
}
Invoke-Checked 'Gateway vet' {
    Push-Location 'services/gateway'
    try { go vet ./... } finally { Pop-Location }
}

if (Get-Command docker -ErrorAction SilentlyContinue) {
    docker info *> $null
    if ($LASTEXITCODE -eq 0) {
        Invoke-Checked 'Compose smoke check' {
            $env:COMPOSE_DISABLE_ENV_FILE = '1'
            $env:COOKIST_AUTH_MODE = 'demo'
            $env:COOKIST_DEPLOYMENTS_ENABLED = 'false'
            $env:COOKIST_BILLING_ENABLED = 'false'
            $env:COOKIST_SELF_SERVICE_BILLING = 'false'
            $env:ALLOWED_ORIGINS = 'http://localhost:8080,http://127.0.0.1:8080'
            docker compose up --build --detach
            if ($LASTEXITCODE -ne 0) { throw "docker compose up failed" }
            $ready = $false
            for ($attempt = 0; $attempt -lt 60; $attempt++) {
                try {
                    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8080/health' -TimeoutSec 5
                    if ($health.status -eq 'ok') { $ready = $true; break }
                } catch {}
                Start-Sleep -Seconds 2
            }
            if (-not $ready) { throw "Compose health check timed out" }
            $global:LASTEXITCODE = 0
        }
        $previousErrorActionPreference = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        docker compose down --volumes --remove-orphans 2>&1 | Out-Null
        $ErrorActionPreference = $previousErrorActionPreference
    } else {
        Add-Failure 'Docker daemon is unavailable'
    }
} else {
    Add-Failure 'Docker CLI is unavailable'
}

if (Get-Command terraform -ErrorAction SilentlyContinue) {
    Invoke-Checked 'Observability Terraform tests' {
        Push-Location 'deploy/observability'
        try { terraform test } finally { Pop-Location }
    }
} else {
    Add-Failure 'Terraform CLI is unavailable'
}

if (-not $SkipCandidateImages) {
    if (Get-Command gh -ErrorAction SilentlyContinue) {
        $variableNames = @(
            'CANDIDATE_COGNITO_ISSUER',
            'CANDIDATE_COGNITO_CLIENT_ID',
            'CANDIDATE_COGNITO_DOMAIN',
            'ROLLBACK_BASE_REVISION'
        )
        $variables = gh variable list --json name,value 2>$null | ConvertFrom-Json
        foreach ($name in $variableNames) {
            if (-not ($variables | Where-Object name -eq $name)) {
                Add-Failure "Missing GitHub repository variable: $name"
            }
        }
        if ($failures.Count -eq 0 -or -not ($failures | Where-Object { $_ -like 'Missing GitHub repository variable:*' })) {
            Add-Pass 'Candidate repository variables'
        }
    } else {
        Add-Failure 'GitHub CLI is unavailable'
    }
}

Write-Host "`n=== Production readiness verdict ===" -ForegroundColor Cyan
foreach ($pass in $passes) {
    Write-Host "PASS  $pass" -ForegroundColor Green
}
foreach ($failure in $failures) {
    Write-Host "FAIL  $failure" -ForegroundColor Red
}

if ($failures.Count -gt 0) {
    Write-Host "`nPRODUCTION READINESS: FAILED ($($failures.Count) blocking findings)" -ForegroundColor Red
    exit 1
}

Write-Host "`nPRODUCTION READINESS: PASSED" -ForegroundColor Green
