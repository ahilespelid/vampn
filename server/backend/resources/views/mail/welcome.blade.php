{{-- Приветственное письмо в стиле сайта vampn.ru: цвета и кнопка из site/home.css, рисунок - resources/mail/vampn.jpg (карточка сайта og.png).
     Почтовые программы понимают только таблицы и стили в самих тегах; рисунок вложен в письмо и виден без загрузки с сайта. Ключа в письме нет. --}}
@php
    $font = "font-family:'IBM Plex Sans','Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;";
@endphp
<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>{{ $title }}</title>
<style>
  body { margin: 0; padding: 0; }
  @@media (max-width: 620px) {
    .pad { padding: 26px 22px 30px !important; }
    .title { font-size: 26px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#0b0e16;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#0b0e16;">{{ $lead }} Приложение для Windows, macOS и Android: vampn.ru</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0b0e16" style="background-color:#0b0e16;">
<tr><td align="center" style="padding:24px 12px 32px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
  <tr><td bgcolor="#0c1225" style="background-color:#0c1225;border:1px solid #30405e;border-radius:24px;overflow:hidden;">
    <a href="{{ $site }}" style="display:block;text-decoration:none;"><img src="{{ $message->embed(resource_path('mail/vampn.jpg')) }}" width="600" alt="vampn. Всегда на связи" style="display:block;width:100%;max-width:600px;height:auto;border:0;border-radius:23px 23px 0 0;background-color:#14245f;color:#eaf6ff;{!! $font !!}font-size:24px;line-height:72px;font-weight:600;text-align:center;"></a>
    <div class="pad" style="padding:32px 36px 36px;{!! $font !!}color:#eaf6ff;">
      <h1 class="title" style="margin:0 0 12px;{!! $font !!}font-size:30px;line-height:1.1;font-weight:600;letter-spacing:-0.03em;color:#eaf6ff;">{{ $title }}</h1>
      <p style="margin:0 0 24px;font-size:17px;line-height:1.5;color:#d5e4f8;">{{ $lead }}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
@foreach ($steps as $i => $step)
      <tr>
        <td width="42" valign="top" style="padding:0 0 16px;"><div style="width:28px;height:28px;border-radius:14px;background-color:#14245f;{!! $font !!}font-size:15px;line-height:28px;font-weight:600;color:#eaf6ff;text-align:center;">{{ $i + 1 }}</div></td>
        <td valign="top" style="padding:2px 0 16px;{!! $font !!}font-size:16px;line-height:1.5;color:#eaf6ff;">{{ $step }}@if ($i === 0) на <a href="{{ $site }}" style="color:#59b7ff;">vampn.ru</a>@endif</td>
      </tr>
@endforeach
      </table>
      <p style="margin:4px 0 26px;font-size:16px;line-height:1.5;color:#d5e4f8;">{{ $tail }}</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td bgcolor="#ffcb3d" style="background-color:#ffcb3d;border-radius:14px;"><a href="{{ $site }}" style="display:inline-block;padding:14px 28px;{!! $font !!}font-size:17px;line-height:20px;font-weight:600;color:#0b0e16;text-decoration:none;border-radius:14px;">Скачать приложение</a></td>
      </tr></table>
      <p style="margin:12px 0 0;font-size:14px;line-height:1.4;color:#b9cbe6;">Для Windows, macOS и Android</p>
    </div>
  </td></tr>
  <tr><td align="center" style="padding:20px 16px 0;{!! $font !!}font-size:13px;line-height:1.5;color:#b9cbe6;">Ключ в письмах не приходит: он есть только в приложении.<br><a href="{{ $site }}" style="color:#b9cbe6;">vampn.ru</a></td></tr>
  </table>
</td></tr>
</table>
</body>
</html>
