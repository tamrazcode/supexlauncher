param([switch]$Quiet, [switch]$DeleteData)

$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$InstallDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DataDir = Join-Path $env:LOCALAPPDATA 'supex'
$WebViewDir = Join-Path $env:LOCALAPPDATA 'com.supex.launcher'
$InstallerWebViewDir = Join-Path $env:LOCALAPPDATA 'com.supex.installer'

$T = @{
  'en' = @{
  title = 'Uninstall Supex Launcher'
  heading = 'Uninstall Supex Launcher?'
  body = 'The app, shortcuts and its entry in Installed apps will be removed. You can keep your data or delete it too.'
  checkbox = 'Also delete app data (worlds, instances, mods, settings, login tokens)'
  hint = 'Data folder:'
  uninstall = 'Uninstall'
  cancel = 'Cancel'
  done = 'Supex Launcher has been uninstalled.'
  dataDeleted = 'App data has been deleted.'
  dataKept = 'App data has been kept.'
  };
  'ru' = @{
  title = 'Удаление Supex Launcher'
  heading = 'Удалить Supex Launcher?'
  body = 'Приложение, ярлыки и запись в «Установленных приложениях» будут удалены. Данные можно сохранить или удалить вместе с приложением.'
  checkbox = 'Также удалить данные приложения (миры, инстансы, моды, настройки, токены входа)'
  hint = 'Папка данных:'
  uninstall = 'Удалить'
  cancel = 'Отмена'
  done = 'Supex Launcher удалён.'
  dataDeleted = 'Данные приложения удалены.'
  dataKept = 'Данные приложения сохранены.'
  };
  'es' = @{
  title = 'Desinstalar el lanzador Supex'
  heading = '¿Desinstalar Supex Launcher?'
  body = 'Se eliminarán la aplicación, los accesos directos y la entrada en “Aplicaciones instaladas”. Los datos se pueden guardar o eliminar junto con la aplicación.'
  checkbox = 'También elimine los datos de la aplicación (mundos, instancias, modificaciones, configuraciones, tokens de inicio de sesión)'
  hint = 'Carpeta de datos:'
  uninstall = 'Desinstalar'
  cancel = 'Cancelar'
  done = 'Se ha eliminado el lanzador Supex.'
  dataDeleted = 'Los datos de la aplicación han sido eliminados.'
  dataKept = 'Los datos de la aplicación se han guardado.'
  };
  'de' = @{
  title = 'Deinstallieren Sie Supex Launcher'
  heading = 'Supex Launcher deinstallieren?'
  body = 'Die Anwendung, Verknüpfungen und der Eintrag unter „Installierte Anwendungen“ werden gelöscht. Die Daten können zusammen mit der Bewerbung gespeichert oder gelöscht werden.'
  checkbox = 'Löschen Sie auch Anwendungsdaten (Welten, Instanzen, Mods, Einstellungen, Login-Tokens).'
  hint = 'Datenordner:'
  uninstall = 'Deinstallieren'
  cancel = 'Stornieren'
  done = 'Supex Launcher wurde entfernt.'
  dataDeleted = 'Bewerbungsdaten wurden gelöscht.'
  dataKept = 'Die Bewerbungsdaten wurden gespeichert.'
  };
  'fr' = @{
  title = 'Désinstaller le lanceur Supex'
  heading = 'Désinstaller Supex Launcher ?'
  body = 'L''application, les raccourcis et l''entrée dans « Applications installées » seront supprimés. Les données peuvent être enregistrées ou supprimées avec l''application.'
  checkbox = 'Supprimez également les données de l''application (mondes, instances, mods, paramètres, jetons de connexion)'
  hint = 'Dossier de données :'
  uninstall = 'Désinstaller'
  cancel = 'Annuler'
  done = 'Supex Launcher a été supprimé.'
  dataDeleted = 'Les données de candidature ont été supprimées.'
  dataKept = 'Les données de l''application ont été enregistrées.'
  };
  'it' = @{
  title = 'Disinstallare Supex Launcher'
  heading = 'Disinstallare Supex Launcher?'
  body = 'L''applicazione, i collegamenti e la voce in "Applicazioni installate" verranno eliminati. I dati possono essere salvati o cancellati insieme all''applicazione.'
  checkbox = 'Elimina anche i dati dell''applicazione (mondi, istanze, mod, impostazioni, token di accesso)'
  hint = 'Cartella dati:'
  uninstall = 'Disinstallare'
  cancel = 'Cancellare'
  done = 'Il launcher Supex è stato rimosso.'
  dataDeleted = 'I dati dell''applicazione sono stati eliminati.'
  dataKept = 'I dati dell''applicazione sono stati salvati.'
  };
  'pt-BR' = @{
  title = 'Desinstalar o lançador Supex'
  heading = 'Desinstalar o Supex Launcher?'
  body = 'O aplicativo, os atalhos e a entrada em “Aplicativos instalados” serão excluídos. Os dados podem ser salvos ou excluídos junto com o aplicativo.'
  checkbox = 'Exclua também os dados do aplicativo (mundos, instâncias, mods, configurações, tokens de login)'
  hint = 'Pasta de dados:'
  uninstall = 'Desinstalar'
  cancel = 'Cancelar'
  done = 'O lançador Supex foi removido.'
  dataDeleted = 'Os dados do aplicativo foram excluídos.'
  dataKept = 'Os dados do aplicativo foram salvos.'
  };
  'pl' = @{
  title = 'Odinstaluj Supex Launcher'
  heading = 'Odinstalować Supex Launcher?'
  body = 'Aplikacja, skróty i wpis w „Zainstalowanych aplikacjach” zostaną usunięte. Dane można zapisać lub usunąć wraz z aplikacją.'
  checkbox = 'Usuń także dane aplikacji (światy, instancje, mody, ustawienia, tokeny logowania)'
  hint = 'Folder danych:'
  uninstall = 'Odinstaluj'
  cancel = 'Anulować'
  done = 'Supex Launcher został usunięty.'
  dataDeleted = 'Dane aplikacji zostały usunięte.'
  dataKept = 'Dane aplikacji zostały zapisane.'
  };
  'uk' = @{
  title = 'Видалити Supex Launcher'
  heading = 'Видалити Supex Launcher?'
  body = 'Програма, ярлики та запис у «Встановлених програмах» будуть видалені. Дані можна зберегти або видалити разом із програмою.'
  checkbox = 'Також видалити дані програми (світи, інстанси, моди, налаштування, токени входу)'
  hint = 'Папка даних:'
  uninstall = 'Видалити'
  cancel = 'Скасування'
  done = 'Supex Launcher вилучено.'
  dataDeleted = 'Ці програми видалені.'
  dataKept = 'Ці програми збережені.'
  };
  'tr' = @{
  title = 'Supex Launcher''ı Kaldırma'
  heading = 'Supex Launcher kaldırılsın mı?'
  body = 'Uygulama, kısayollar ve “Yüklü uygulamalar” içindeki giriş silinecektir. Veriler uygulamayla birlikte kaydedilebilir veya silinebilir.'
  checkbox = 'Ayrıca uygulama verilerini de silin (dünyalar, örnekler, modlar, ayarlar, oturum açma belirteçleri)'
  hint = 'Veri klasörü:'
  uninstall = 'Kaldır'
  cancel = 'İptal etmek'
  done = 'Supex Başlatıcı kaldırıldı.'
  dataDeleted = 'Uygulama verileri silindi.'
  dataKept = 'Uygulama verileri kaydedildi.'
  };
  'zh-CN' = @{
  title = '卸载 Superex 启动器'
  heading = '卸载 Superex 启动器？'
  body = '应用程序、快捷方式以及“已安装的应用程序”中的条目将被删除。数据可以与应用程序一起保存或删除。'
  checkbox = '同时删除应用程序数据（世界、实例、模组、设置、登录令牌）'
  hint = '数据文件夹：'
  uninstall = '卸载'
  cancel = '取消'
  done = 'Supex 启动器已被删除。'
  dataDeleted = '应用程序数据已被删除。'
  dataKept = '申请数据已保存。'
  };
  'ja' = @{
  title = 'Supex ランチャーをアンインストールする'
  heading = 'Supex Launcherをアンインストールしますか?'
  body = 'アプリケーション、ショートカット、および「インストールされているアプリケーション」のエントリが削除されます。データはアプリケーションと一緒に保存または削除できます。'
  checkbox = 'アプリケーション データ (ワールド、インスタンス、MOD、設定、ログイン トークン) も削除します。'
  hint = 'データフォルダ:'
  uninstall = 'アンインストール'
  cancel = 'キャンセル'
  done = 'Supex ランチャーは削除されました。'
  dataDeleted = '申請データは削除されました。'
  dataKept = 'アプリケーションデータが保存されました。'
  };
  'ko' = @{
  title = 'Supex 런처 제거'
  heading = 'Supex Launcher를 제거하시겠습니까?'
  body = '애플리케이션, 바로가기 및 "설치된 애플리케이션" 항목이 삭제됩니다. 데이터는 애플리케이션과 함께 저장되거나 삭제될 수 있습니다.'
  checkbox = '애플리케이션 데이터(월드, 인스턴스, 모드, 설정, 로그인 토큰)도 삭제합니다.'
  hint = '데이터 폴더:'
  uninstall = '제거'
  cancel = '취소'
  done = 'Supex 런처가 삭제되었습니다.'
  dataDeleted = '애플리케이션 데이터가 삭제되었습니다.'
  dataKept = '애플리케이션 데이터가 저장되었습니다.'
  }
}

$lang = 'en'
switch -Regex ([System.Globalization.CultureInfo]::CurrentUICulture.Name) {
  '^ru' { $lang = 'ru' }
  '^uk' { $lang = 'uk' }
  '^es' { $lang = 'es' }
  '^de' { $lang = 'de' }
  '^fr' { $lang = 'fr' }
  '^it' { $lang = 'it' }
  '^pt' { $lang = 'pt-BR' }
  '^pl' { $lang = 'pl' }
  '^tr' { $lang = 'tr' }
  '^zh' { $lang = 'zh-CN' }
  '^ja' { $lang = 'ja' }
  '^ko' { $lang = 'ko' }
}
$s = $T[$lang]

function Remove-SupexCredentials {
  $lines = (& cmdkey.exe /list 2>$null) -join "`n"
  foreach ($m in [regex]::Matches($lines, 'target=([^\s]*com\.supex\.launcher\.tokens[^\s]*)')) {
    $target = $m.Groups[1].Value
    & cmdkey.exe "/delete:$target" | Out-Null
  }
}

function Invoke-SupexUninstall {
  param([bool]$DeleteAppData)
  Get-Process supex -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Milliseconds 500

  $desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Supex.lnk'
  $startMenuLink = Join-Path ([Environment]::GetFolderPath('Programs')) 'Supex.lnk'
  if (Test-Path -LiteralPath $desktopLink) { Remove-Item -LiteralPath $desktopLink -Force }
  if (Test-Path -LiteralPath $startMenuLink) { Remove-Item -LiteralPath $startMenuLink -Force }
  Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SupexLauncher' -Recurse -Force

  if ($DeleteAppData) {
    foreach ($dir in @($DataDir, $WebViewDir, $InstallerWebViewDir)) {
      if ($dir -and (Test-Path -LiteralPath $dir)) {
        Remove-Item -LiteralPath $dir -Recurse -Force
      }
    }
    Remove-SupexCredentials
  }

  $escapedDir = $InstallDir.Replace("'", "''")
  # Only remove known Supex launcher files and then remove the directory only if it is empty
  $cleanup = "Start-Sleep -Milliseconds 1200; for (`$i = 0; `$i -lt 15; `$i++) { foreach (`$f in @('supex.exe','supex.ico','uninstall.ps1')) { `$p = Join-Path '$escapedDir' `$f; if (Test-Path -LiteralPath `$p) { Remove-Item -LiteralPath `$p -Force -ErrorAction SilentlyContinue } }; if ((Test-Path -LiteralPath '$escapedDir') -and -not (Get-ChildItem -LiteralPath '$escapedDir' -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath '$escapedDir' -Force -ErrorAction SilentlyContinue; break }; Start-Sleep -Milliseconds 400 }"
  Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $cleanup | Out-Null
}

if ($Quiet) {
  Invoke-SupexUninstall -DeleteAppData ([bool]$DeleteData.IsPresent)
  exit 0
}

$form = New-Object System.Windows.Forms.Form
$form.Text = $s.title
$form.ClientSize = New-Object System.Drawing.Size(480, 250)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(9, 11, 15)
$form.ForeColor = [System.Drawing.Color]::FromArgb(244, 244, 245)
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$exePath = Join-Path $InstallDir 'supex.exe'
if (Test-Path -LiteralPath $exePath) {
  try { $form.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($exePath) } catch {}
}

$heading = New-Object System.Windows.Forms.Label
$heading.Text = $s.heading
$heading.Font = New-Object System.Drawing.Font('Segoe UI', 14, [System.Drawing.FontStyle]::Bold)
$heading.ForeColor = [System.Drawing.Color]::White
$heading.Location = New-Object System.Drawing.Point(24, 20)
$heading.Size = New-Object System.Drawing.Size(432, 30)
$form.Controls.Add($heading)

$body = New-Object System.Windows.Forms.Label
$body.Text = $s.body
$body.ForeColor = [System.Drawing.Color]::FromArgb(161, 161, 170)
$body.Location = New-Object System.Drawing.Point(24, 56)
$body.Size = New-Object System.Drawing.Size(432, 44)
$form.Controls.Add($body)

$checkbox = New-Object System.Windows.Forms.CheckBox
$checkbox.Text = $s.checkbox
$checkbox.ForeColor = [System.Drawing.Color]::White
$checkbox.BackColor = [System.Drawing.Color]::Transparent
$checkbox.Location = New-Object System.Drawing.Point(24, 110)
$checkbox.Size = New-Object System.Drawing.Size(432, 26)
$form.Controls.Add($checkbox)

$hint = New-Object System.Windows.Forms.Label
$hint.Text = $s.hint + ' ' + (Join-Path $DataDir 'Supex\data')
$hint.ForeColor = [System.Drawing.Color]::FromArgb(113, 113, 122)
$hint.Font = New-Object System.Drawing.Font('Segoe UI', 8.5)
$hint.Location = New-Object System.Drawing.Point(24, 142)
$hint.Size = New-Object System.Drawing.Size(432, 22)
$form.Controls.Add($hint)

$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = $s.cancel
$cancel.FlatStyle = 'Flat'
$cancel.FlatAppearance.BorderSize = 0
$cancel.BackColor = [System.Drawing.Color]::FromArgb(39, 39, 42)
$cancel.ForeColor = [System.Drawing.Color]::White
$cancel.Location = New-Object System.Drawing.Point(256, 196)
$cancel.Size = New-Object System.Drawing.Size(96, 34)
$form.Controls.Add($cancel)

$uninstall = New-Object System.Windows.Forms.Button
$uninstall.Text = $s.uninstall
$uninstall.FlatStyle = 'Flat'
$uninstall.FlatAppearance.BorderSize = 0
$uninstall.BackColor = [System.Drawing.Color]::FromArgb(16, 185, 129)
$uninstall.ForeColor = [System.Drawing.Color]::White
$uninstall.Location = New-Object System.Drawing.Point(360, 196)
$uninstall.Size = New-Object System.Drawing.Size(96, 34)
$form.Controls.Add($uninstall)

$form.AcceptButton = $uninstall
$form.CancelButton = $cancel
$cancel.Add_Click({ $form.Close() })
$uninstall.Add_Click({
  $uninstall.Enabled = $false
  $cancel.Enabled = $false
  $deleteData = [bool]$checkbox.Checked
  Invoke-SupexUninstall -DeleteAppData $deleteData
  $msg = $s.done + "`n`n" + $(if ($deleteData) { $s.dataDeleted } else { $s.dataKept })
  [System.Windows.Forms.MessageBox]::Show($form, $msg, $s.title, [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information) | Out-Null
  $form.Close()
})

[void]$form.ShowDialog()
