#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Stephen Davidson
# Writes site/static/voice/*.bin. Run from a folder holding the models: Kokoro (k.onnx, v.bin), sherpa-onnx's
# vits-vctk and vits-piper-ru_RU-dmitri-medium. pip: kokoro-onnx misaki[ja,zh] unidic-lite piper-tts
# sherpa-onnx scipy
import io, json, os, struct, wave
import numpy as np
import scipy.signal as sg
import sherpa_onnx as so
from kokoro_onnx import Kokoro
from misaki import ja, zh
from piper import PiperVoice

HERE = os.path.dirname(os.path.abspath(__file__))
K = Kokoro("k.onnx", "v.bin")
STEPS = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97,
	107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876,
	963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358,
	5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086,
	29794, 32767]
INDEX = [-1, -1, -1, -1, 2, 4, 6, 8]


def encode(pcm):
	pred = idx = 0
	nib = []
	for s in pcm:
		step = STEPS[idx]
		d = s - pred
		code = 8 if d < 0 else 0
		d = abs(d)
		delta = step >> 3
		for bit, part in ((4, step), (2, step >> 1), (1, step >> 2)):
			if d >= part:
				code |= bit
				d -= part
				delta += part
		pred = max(-32768, min(32767, pred - delta if code & 8 else pred + delta))
		idx = max(0, min(88, idx + INDEX[code & 7]))
		nib.append(code)
	if len(nib) & 1:
		nib.append(0)
	return bytes(nib[i] | nib[i + 1] << 4 for i in range(0, len(nib), 2))


ns={"encode":encode}
def res(a,rate):
    return sg.resample_poly(np.asarray(a,dtype=np.float64),8000,rate)
def adpcm(x):
    import numpy as np
    loud=np.nonzero(np.abs(x)>0.02*np.abs(x).max())[0]; x=x[max(loud[0]-80,0):loud[-1]+160]
    return ns["encode"]([int(v) for v in x*24000/np.abs(x).max()])
def res(a,rate):
    import scipy.signal as sg
    return sg.resample_poly(np.asarray(a,dtype=np.float64),8000,rate)
def kok(voice,lang):
    def f(w):
        a,r=K.create(w+".",voice=voice,lang=lang,speed=1.25 if voice in ("bf_emma","if_sara") else 1.0); return adpcm(res(a,r))
    return f
def kokp(G,voice):
    g=G()
    def f(w):
        o=g(w); p=o[0] if isinstance(o,tuple) else o
        a,r=K.create(p,voice=voice,is_phonemes=True); return adpcm(res(a,r))
    return f
P=PiperVoice.load("vits-piper-ru_RU-dmitri-medium/ru_RU-dmitri-medium.onnx")
def ru(w):
    buf=io.BytesIO()
    with wave.open(buf,"wb") as f: P.synthesize_wav(w+".",f)
    buf.seek(0); r=wave.open(buf); return adpcm(res(np.frombuffer(r.readframes(10**7),dtype=np.int16),r.getframerate()))
V="vits-vctk/"
t=so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(vits=so.OfflineTtsVitsModelConfig(model=V+"vits-vctk.onnx",tokens=V+"tokens.txt",lexicon=V+"lexicon.txt"),num_threads=1)))
def au(w):	# VCTK speaker p326 (sid 28), a little slower
    r=t.generate(w+".",sid=28,speed=0.85); return adpcm(res(r.samples,r.sample_rate))
EN="zero one two three four five six seven eight nine channel".split()
packs=[("en-us","English (US), female",kok("af_heart","en-us"),EN),("en-us-m","English (US), male",kok("am_michael","en-us"),EN),
("en-gb","English (British), female",kok("bf_emma","en-gb"),EN),("en-au","English (Australian), male",au,EN),
("es","Español",kok("ef_dora","es"),"cero uno dos tres cuatro cinco seis siete ocho nueve canal".split()),
("fr","Français",kok("ff_siwis","fr-fr"),"zéro un deux trois quatre cinq six sept huit neuf canal".split()),
("it","Italiano",kok("if_sara","it"),"zero uno due tre quattro cinque sei sette otto nove canale".split()),
("ja","日本語",kokp(ja.JAG2P,"jf_alpha"),"ゼロ いち に さん よん ご ろく なな はち きゅう チャンネル".split()),
("zh","中文",kokp(zh.ZHG2P,"zf_xiaoxiao"),"零 一 二 三 四 五 六 七 八 九 频道".split()),
("ru","Русский",ru,"ноль один два три четыре пять шесть семь восемь девять канал".split())]
out=os.path.join(HERE,"..","site","static","voice"); os.makedirs(out,exist_ok=True)
import json
idx=[]
for pid,label,fn,words in packs:
    d=[fn(w) for w in words]
    b=b"N5VP"+struct.pack("<BBH",1,len(d),0)+pid.encode().ljust(8,b"\0")+b"".join(struct.pack("<H",len(x)) for x in d)+b"".join(d)
    open(f"{out}/{pid}.bin","wb").write(b); idx.append({"id":pid,"label":label}); print(pid,len(b),flush=True)
json.dump(idx,open(f"{out}/index.json","w"),ensure_ascii=False)
