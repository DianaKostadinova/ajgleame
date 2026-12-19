# Template. Copy to mfa-login.ps1 (ignored by git) and fill in your account and device.
# Refresh the `mfa` AWS profile with a 36-hour MFA-backed session.
#   powershell -File infra\aws\mfa-login.ps1
param(
  [string]$Serial = "arn:aws:iam::<account-id>:mfa/<device-name>",
  [string]$SourceProfile = "long-term",
  [int]$DurationSeconds = 129600
)
$ErrorActionPreference = "Stop"

Remove-Item Env:AWS_ACCESS_KEY_ID, Env:AWS_SECRET_ACCESS_KEY, Env:AWS_SESSION_TOKEN -ErrorAction SilentlyContinue

$Code = Read-Host "6-digit code from your authenticator app"
$raw = aws --profile $SourceProfile sts get-session-token --serial-number $Serial --token-code $Code `
  --duration-seconds $DurationSeconds --output json
if (-not $raw) { throw "get-session-token returned nothing: check that the code is current and the serial is $Serial" }
$c = ($raw | ConvertFrom-Json).Credentials

aws configure set aws_access_key_id     $c.AccessKeyId     --profile mfa
aws configure set aws_secret_access_key $c.SecretAccessKey --profile mfa
aws configure set aws_session_token     $c.SessionToken    --profile mfa
aws configure set region eu-north-1 --profile mfa
Write-Host "mfa profile refreshed; valid until $($c.Expiration)" -ForegroundColor Green
aws --profile mfa sts get-caller-identity --query Arn --output text
