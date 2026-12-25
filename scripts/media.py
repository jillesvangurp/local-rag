"""Local speech recognition and public YouTube metadata, never browser cookies."""
import json
import os
import re
import sys

def youtube(key):
    import yt_dlp
    if not re.fullmatch(r'[a-zA-Z0-9_-]{11}', key):
        raise ValueError('Invalid video')
    options = dict(quiet=True, no_warnings=True, skip_download=True, noplaylist=True,
                   js_runtimes={'node': {}}, socket_timeout=12, retries=1, extractor_retries=1)
    with yt_dlp.YoutubeDL(options) as client:
        item = client.extract_info('https://www.youtube.com/watch?v=' + key, download=False)
    tracks = []
    for field in ('subtitles', 'automatic_captions'):
        for lang, formats in (item.get(field) or {}).items():
            track = next((f for f in formats if f.get('ext') == 'json3' and 'tlang=' not in f['url']), None)
            if track:
                tracks.append(dict(lang=lang,url=track['url'],manual=field=='subtitles'))
    return dict(duration=int(item.get('duration') or 0), lang=item.get('language'),
                chapters=[dict(start=int(c['start_time']),title=c.get('title') or 'Chapter')
                          for c in (item.get('chapters') or [])], captions=tracks[:30])

def transcribe(path=None):
    from faster_whisper import WhisperModel
    model = WhisperModel('base', device='cpu', compute_type='int8',
                         download_root=os.path.join(os.environ.get('READER_DATA_DIR') or 'data', 'whisper'), local_files_only=bool(path))
    if path:
        import subprocess
        import numpy as np
        with open(path, 'rb') as audio:
            pcm = subprocess.check_output(['ffmpeg', '-v', 'error', '-protocol_whitelist', 'pipe',
                '-i', 'pipe:0', '-vn', '-t', '14400', '-ar', '16000', '-ac', '1', '-f', 'f32le', '-'],
                stdin=audio,timeout=300)
        segments, info = model.transcribe(np.frombuffer(pcm,dtype=np.float32), beam_size=2, vad_filter=True)
        return dict(duration=int(info.duration),language=info.language,
                    cues=[dict(start=int(s.start),text=s.text.strip()) for s in segments])

if __name__ == '__main__':
    command = sys.argv[1]
    if command == 'youtube':
        result = youtube(sys.argv[2])
    elif command == 'setup':
        result = transcribe()
    elif command == 'transcribe':
        result = transcribe(sys.argv[2])
    else:
        raise ValueError('Unknown command')
    print(json.dumps(result,ensure_ascii=False))
