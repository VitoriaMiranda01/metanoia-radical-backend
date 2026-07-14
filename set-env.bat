@echo off
setlocal enabledelayedexpansion

set CERT_CONTENT=
for /f "delims=" %%i in (cert_b64.txt) do set CERT_CONTENT=!CERT_CONTENT!%%i

set KEY_CONTENT=
for /f "delims=" %%i in (key_b64.txt) do set KEY_CONTENT=!KEY_CONTENT!%%i

gcloud run services update metanoia-backend --region us-central1 --set-env-vars "SICOOB_CLIENT_ID=423fd72b-4374-455a-b5a7-11485020e54d,SICOOB_CERT_PASS=123456,SICOOB_CERT_CONTENT=!CERT_CONTENT!,SICOOB_KEY_CONTENT=!KEY_CONTENT!"

echo Done!
