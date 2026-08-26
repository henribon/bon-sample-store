#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
preparar-sample.py — prepara um sample para entrar na loja.

O que ele faz com um arquivo de áudio:
  1. gera o preview leve em previews/<id>.mp3 (o site toca este)
  2. calcula a forma de onda (a "montanha" que aparece no canal)
  3. descobre BPM, tom, duração e tamanho
  4. cospe o bloco JSON pronto para o data/samples.json

O arquivo original (WAV pesado) continua só no seu Google Drive — é ele
que vai por email. O preview é o que fica no GitHub.

Uso:
    python tools/preparar-sample.py "C:/caminho/Meu Sample.wav" \
        --drive-id 1AbC... --categoria Melodias --tipo melody

    # já escreve direto no data/samples.json:
    python tools/preparar-sample.py "arquivo.wav" --drive-id 1AbC... --adicionar

Precisa do ffmpeg instalado e no PATH.
"""

import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import unicodedata

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREVIEWS = os.path.join(RAIZ, 'previews')
CATALOGO = os.path.join(RAIZ, 'data', 'samples.json')

QTD_PICOS = 240          # quantas barrinhas a forma de onda tem
BITRATE_PREVIEW = '128k'


# ----------------------------------------------------------------- utilidades

def exigir_ffmpeg():
    if shutil.which('ffmpeg') is None:
        sys.exit('ERRO: preciso do ffmpeg no PATH. Baixe em https://ffmpeg.org/download.html')


def slug(texto):
    texto = unicodedata.normalize('NFKD', texto).encode('ascii', 'ignore').decode()
    texto = re.sub(r'[^a-zA-Z0-9]+', '-', texto).strip('-').lower()
    return re.sub(r'-{2,}', '-', texto)


def rodar(args):
    r = subprocess.run(args, capture_output=True)
    if r.returncode != 0:
        sys.exit('ERRO no ffmpeg:\n' + r.stderr.decode('utf-8', 'replace')[-800:])
    return r.stdout


# ------------------------------------------------------------------- análise

def specs(caminho):
    """Duração, canais, taxa e bits — via ffprobe, com queda para o cabeçalho WAV."""
    if shutil.which('ffprobe'):
        saida = rodar(['ffprobe', '-v', 'quiet', '-print_format', 'json',
                       '-show_format', '-show_streams', caminho])
        d = json.loads(saida)
        fluxo = next((s for s in d['streams'] if s.get('codec_type') == 'audio'), None)
        if fluxo:
            bits = fluxo.get('bits_per_raw_sample') or fluxo.get('bits_per_sample') or 0
            return {
                'dur': float(d['format']['duration']),
                'ch': int(fluxo.get('channels', 2)),
                'sr': int(fluxo.get('sample_rate', 44100)),
                'bits': int(bits) or 16,
            }
    return specs_wav(caminho)


def specs_wav(caminho):
    with open(caminho, 'rb') as f:
        d = f.read(4096)
    if d[:4] != b'RIFF':
        sys.exit('ERRO: não consegui ler as specs deste arquivo.')
    pos, fmt = 12, None
    while pos < len(d) - 8:
        cid, sz = d[pos:pos + 4], struct.unpack('<I', d[pos + 4:pos + 8])[0]
        if cid == b'fmt ':
            f_ = struct.unpack('<HHIIHH', d[pos + 8:pos + 24])
            fmt = {'ch': f_[1], 'sr': f_[2], 'byterate': f_[3], 'bits': f_[5]}
            break
        pos += 8 + sz + (sz & 1)
    tamanho = os.path.getsize(caminho)
    return {'dur': tamanho / fmt['byterate'], 'ch': fmt['ch'],
            'sr': fmt['sr'], 'bits': fmt['bits']}


def achar_tom(nome):
    """Procura o tom no nome do arquivo: Dm, F# min, Bbmaj, A menor..."""
    m = re.search(r'\b([A-G][#b]?)\s*'
                  r'(m(?:in(?:or)?)?|menor|maj(?:or)?|maior)?\b(?![a-zA-Z])', nome)
    if not m:
        return None, '—'
    tom = m.group(1)
    sufixo = (m.group(2) or '').lower()
    if sufixo.startswith(('m', 'men')) and not sufixo.startswith('maj') and not sufixo.startswith('maior'):
        return tom, 'Menor'
    if sufixo.startswith(('maj', 'maior')):
        return tom, 'Maior'
    return tom, '—'


def achar_bpm(nome, dur):
    """
    Descobre o BPM. Se o sample for um loop fechado, a conta
    (compassos x 4 x 60 / duração) dá um número redondo — e essa conta
    corrige typo no nome do arquivo (ex.: '11bpm' que era 111).
    """
    candidatos = []
    for compassos in (1, 2, 4, 8, 16, 32, 64):
        bpm = compassos * 4 * 60 / dur
        if 60 <= bpm <= 200 and abs(bpm - round(bpm)) < 0.06:
            candidatos.append((round(bpm), compassos))

    m = re.search(r'(\d{1,3})\s*bpm', nome, re.I)
    do_nome = int(m.group(1)) if m else None

    if do_nome:
        for bpm, comp in candidatos:                 # bate exatamente
            if bpm == do_nome:
                return bpm, comp, 'nome do arquivo confere com a duração'
        for bpm, comp in candidatos:                 # nome truncado: 11 -> 111
            if str(bpm).startswith(str(do_nome)) and do_nome < 40:
                return bpm, comp, 'nome dizia "%dbpm", a duração mostra %d' % (do_nome, bpm)
        if do_nome >= 40:
            return do_nome, None, 'veio do nome do arquivo'

    if candidatos:
        bpm, comp = candidatos[0]
        return bpm, comp, 'calculado pela duração do loop'
    return 120, None, 'não descobri — chutei 120, corrija na mão'


# -------------------------------------------------------------- preview/onda

def gerar_preview(entrada, destino):
    rodar(['ffmpeg', '-y', '-v', 'error', '-i', entrada,
           '-codec:a', 'libmp3lame', '-b:a', BITRATE_PREVIEW, '-ar', '44100', destino])
    return os.path.getsize(destino)


def calcular_picos(entrada, quantidade=QTD_PICOS):
    """Mono 8 kHz -> N barrinhas de 0 a 100."""
    cru = rodar(['ffmpeg', '-v', 'error', '-i', entrada,
                 '-ac', '1', '-ar', '8000', '-f', 's16le', '-'])
    total = len(cru) // 2
    if total == 0:
        return [0] * quantidade
    amostras = struct.unpack('<%dh' % total, cru[:total * 2])

    tamanho_balde = max(1, total // quantidade)
    picos = []
    for i in range(quantidade):
        pedaco = amostras[i * tamanho_balde:(i + 1) * tamanho_balde]
        picos.append(max((abs(v) for v in pedaco), default=0))

    teto = max(picos) or 1
    return [round(p / teto * 100) for p in picos]


def mmss(segundos):
    return '%d:%02d' % (int(segundos) // 60, int(segundos) % 60)


def tamanho_legivel(bytes_):
    mb = bytes_ / (1024 * 1024)
    return ('%.1f MB' % mb) if mb >= 1 else ('%d KB' % round(bytes_ / 1024))


# ------------------------------------------------------------------ programa

def main():
    p = argparse.ArgumentParser(description='Prepara um sample para a loja.')
    p.add_argument('arquivo', help='o WAV/MP3 original')
    p.add_argument('--id', help='identificador (padrão: gerado do nome)')
    p.add_argument('--nome', help='nome que aparece no site')
    p.add_argument('--categoria', default='Melodias')
    p.add_argument('--tipo', default='melody',
                   help='kick, 808, snare, clap, hat, perc, melody, pluck, vocal, fx')
    p.add_argument('--bpm', type=int, help='força um BPM')
    p.add_argument('--tom', help='força um tom (ex.: Dm, F#)')
    p.add_argument('--autor', default='Bon')
    p.add_argument('--tags', default='', help='separadas por vírgula')
    p.add_argument('--descricao', default='')
    p.add_argument('--cor', default='#ff8a00')
    p.add_argument('--drive-id', default='', help='ID do arquivo no Google Drive')
    p.add_argument('--adicionar', action='store_true',
                   help='já grava no data/samples.json')
    args = p.parse_args()

    exigir_ffmpeg()
    if not os.path.isfile(args.arquivo):
        sys.exit('ERRO: não achei o arquivo ' + args.arquivo)

    base = os.path.splitext(os.path.basename(args.arquivo))[0]
    ident = args.id or slug(base)
    limpo = re.sub(r'[\[\]()_]+', ' ', base)
    limpo = re.sub(r'\d{1,3}\s*bpm', '', limpo, flags=re.I)
    limpo = re.sub(r'\s{2,}', ' ', limpo).strip(' -')
    nome = args.nome or limpo

    print('Analisando "%s"...' % base)
    sp = specs(args.arquivo)
    bpm, compassos, motivo = achar_bpm(base, sp['dur'])
    if args.bpm:
        bpm, motivo = args.bpm, 'você mandou na linha de comando'

    tom_auto, escala_auto = achar_tom(base)
    tom = args.tom or tom_auto or '—'
    escala = escala_auto
    if args.tom:
        tom, escala = achar_tom(args.tom + ' ')[0] or args.tom, achar_tom(args.tom + ' ')[1]

    os.makedirs(PREVIEWS, exist_ok=True)
    destino = os.path.join(PREVIEWS, ident + '.mp3')
    print('Gerando o preview...')
    tam_preview = gerar_preview(args.arquivo, destino)
    print('Desenhando a forma de onda...')
    picos = calcular_picos(args.arquivo)

    original = os.path.getsize(args.arquivo)
    entrada = {
        'id': ident,
        'name': nome,
        'category': args.categoria,
        'type': args.tipo,
        'bpm': bpm,
        'key': tom,
        'scale': escala,
        'duration': mmss(sp['dur']),
        'durationSec': round(sp['dur'], 2),
        'format': 'WAV %d-bit / %.1f kHz %s' % (
            sp['bits'], sp['sr'] / 1000, 'estéreo' if sp['ch'] == 2 else 'mono'),
        'size': tamanho_legivel(original),
        'author': args.autor,
        'tags': [t.strip() for t in args.tags.split(',') if t.strip()],
        'description': args.descricao,
        'driveFileId': args.drive_id,
        'preview': 'previews/' + ident + '.mp3',
        'peaks': picos,
        'color': args.cor,
    }

    print()
    print('  duração   : %s (%.2f s)' % (entrada['duration'], sp['dur']))
    print('  BPM       : %s  (%s)' % (bpm, motivo))
    if compassos:
        print('              o loop fecha em %d compassos 4/4' % compassos)
    print('  tom       : %s %s' % (tom, escala if escala != '—' else ''))
    print('  formato   : %s' % entrada['format'])
    print('  original  : %s   ->   preview: %s' % (
        entrada['size'], tamanho_legivel(tam_preview)))
    if not args.drive_id:
        print('  ATENÇÃO   : sem --drive-id, então este sample não pode ser enviado por email.')
    print()

    if args.adicionar:
        with open(CATALOGO, encoding='utf-8') as f:
            cat = json.load(f)
        cat['samples'] = [s for s in cat['samples'] if s.get('id') != ident]
        cat['samples'].insert(0, entrada)
        with open(CATALOGO, 'w', encoding='utf-8') as f:
            json.dump(cat, f, ensure_ascii=False, indent=2)
        print('Gravado em data/samples.json (%d samples no catálogo).' % len(cat['samples']))
    else:
        print('Cole isto dentro de "samples" no data/samples.json:')
        print(json.dumps(entrada, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
