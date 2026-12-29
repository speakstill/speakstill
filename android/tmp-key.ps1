# Cria a chave permanente do SpeakStill para Android. A senha nunca aparece na tela e nada é enviado pela internet.
param([string]$Pasta = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'SpeakStill-chave'), [switch]$SemPausa)
$ErrorActionPreference = 'Stop'
function Espere($texto) { Write-Host ''; Write-Host $texto -ForegroundColor Cyan; if (-not $SemPausa) { [void](Read-Host 'Quando terminar, aperte Enter') } }

$arquivo = Join-Path $Pasta 'speakstill.p12'
if (Test-Path $arquivo) { Write-Host "Já existe uma chave em $arquivo. Nada foi alterado, porque trocar a chave impediria as pessoas de atualizar o app." -ForegroundColor Yellow; exit 1 }

# O keytool vem com o Java
$lugares = @((Get-Command keytool -ErrorAction SilentlyContinue).Source)
if ($env:JAVA_HOME) { $lugares += Join-Path $env:JAVA_HOME 'bin\keytool.exe' }
$lugares += (Get-ChildItem 'C:\Program Files\Eclipse Adoptium\*\bin\keytool.exe', 'C:\Program Files\Java\*\bin\keytool.exe', 'C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe' -ErrorAction SilentlyContinue).FullName
$keytool = $lugares | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $keytool) { Write-Host 'Falta o Java. Rode este comando, espere terminar e abra este arquivo de novo:' -ForegroundColor Yellow; Write-Host '  winget install EclipseAdoptium.Temurin.21.JRE'; exit 1 }

# Senha sorteada, com 32 letras e números
$letras = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
$sorteio = [Security.Cryptography.RandomNumberGenerator]::Create(); $senha = ''; $b = New-Object byte[] 1
while ($senha.Length -lt 32) { $sorteio.GetBytes($b); if ($b[0] -lt 4 * $letras.Length) { $senha += $letras[$b[0] % $letras.Length] } }

[void](New-Item -ItemType Directory -Force $Pasta)
$env:SENHA_CHAVE = $senha
try {
  & $keytool -genkeypair -keystore $arquivo -storetype PKCS12 -storepass:env SENHA_CHAVE -alias speakstill -keyalg RSA -keysize 4096 -validity 18250 -dname 'CN=SpeakStill'
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $arquivo)) { throw 'O Java não conseguiu criar a chave.' }
  [void](& $keytool -list -keystore $arquivo -storetype PKCS12 -storepass:env SENHA_CHAVE -alias speakstill)
  if ($LASTEXITCODE -ne 0) { throw 'A chave foi criada, mas não abriu com a senha.' }
} finally { Remove-Item Env:SENHA_CHAVE }

Write-Host "Chave criada em $arquivo" -ForegroundColor Green
Set-Clipboard -Value $senha
Espere '1 de 3. A SENHA está copiada. Cole no seu gerenciador de senhas, com o nome "Chave do SpeakStill Android", e salve.'
Set-Clipboard -Value $senha
Espere '2 de 3. A SENHA continua copiada. No GitHub, crie o segredo KEYSTORE_PASSWORD, cole e salve.'
Set-Clipboard -Value ([Convert]::ToBase64String([IO.File]::ReadAllBytes($arquivo)))
Espere '3 de 3. Agora a CHAVE está copiada. No GitHub, crie o segredo KEYSTORE_BASE64, cole e salve.'
if (-not $SemPausa) { Set-Clipboard -Value 'pronto' }
Remove-Variable senha
Write-Host ''
Write-Host 'Pronto. Faltam duas coisas:' -ForegroundColor Green
Write-Host "- Copie a pasta $Pasta para um pendrive ou outro lugar seguro, separado da senha."
Write-Host '- Aperte Windows + V e escolha "Limpar tudo", para tirar a senha do histórico de cópias.'
