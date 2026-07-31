# Lê os certificados em base64 como uma única linha (sem quebras)
$cert = (Get-Content -Path "cert_b64.txt" -Raw).Trim() -replace "`r`n", "" -replace "`n", "" -replace "`r", ""
$key  = (Get-Content -Path "key_b64.txt"  -Raw).Trim() -replace "`r`n", "" -replace "`n", "" -replace "`r", ""

Write-Host "Cert length: $($cert.Length)"
Write-Host "Key length:  $($key.Length)"

gcloud run services update metanoia-backend `
  --region us-central1 `
  --set-env-vars "SICOOB_CLIENT_ID=423fd72b-4374-455a-b5a7-11485020e54d,SICOOB_CERT_PASS=123456,SICOOB_CERT_CONTENT=$cert,SICOOB_KEY_CONTENT=$key"

Write-Host "Done!"
