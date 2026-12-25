"""Read supplied data in memory. Never run code from attachments."""
import io
import zipfile
from pathlib import Path

def read_file(path):
    if path.stat().st_size > 50000000:
        raise ValueError("file size")
    return extract(path.name,path.read_bytes())[:30000]

def extract(name,data,depth=0):
    ext = Path(name).suffix.lower()
    stream = io.BytesIO(data)
    if ext in (".py",".pdb",".txt",".jsonld",".csv",".json",".xml",".md"):
        return data.decode("utf-8-sig","replace")[:30000]
    if zipfile.is_zipfile(stream):
        with zipfile.ZipFile(stream) as archive:
            if sum(z.file_size for z in archive.infolist())>50000000:
                raise ValueError("archive size")
            if ext==".zip":
                if depth: return str(archive.namelist()[:100])
                parts=[]
                for z in archive.infolist()[:100]:
                    if z.is_dir(): continue
                    parts.append(z.filename)
                    try: parts.append(extract(z.filename,archive.read(z),depth+1)[:10000])
                    except Exception: parts.append("unavailable")
                    if sum(map(len,parts))>30000: break
                return "\n".join(parts)
    stream.seek(0)
    if ext==".xlsx":
        from openpyxl import load_workbook
        book=load_workbook(stream,read_only=True,data_only=True)
        lines=[]
        try:
            for sheet in book:
                lines.append(sheet.title)
                for row in sheet.iter_rows(max_row=min(sheet.max_row or 1000,1000),max_col=min(sheet.max_column or 50,100),values_only=True):
                    lines.append("\t".join("" if v is None else str(v)[:500] for v in row).rstrip())
                    if sum(map(len,lines))>30000: return "\n".join(lines)
        finally: book.close()
        return "\n".join(lines)
    if ext==".pdf":
        import pymupdf
        with pymupdf.open(stream=data,filetype="pdf") as doc:
            return "\n".join(doc[i].get_text() for i in range(min(len(doc),50)))
    if ext==".docx":
        from docx import Document
        doc=Document(stream)
        return "\n".join([p.text for p in doc.paragraphs]+["|".join(c.text for c in r.cells) for t in doc.tables for r in t.rows])
    if ext==".pptx":
        from pptx import Presentation
        return "\n".join(f"{i}: "+getattr(shape,"text","") for i,s in enumerate(Presentation(stream).slides,1) for shape in s.shapes)
    if ext in (".png",".jpg",".jpeg"):
        from rapidocr_onnxruntime import RapidOCR
        result,_=RapidOCR(intra_op_num_threads=2)(data)
        return "OCR only, pixel coordinates and text: "+str([(box,text) for box,text,_ in result or []])
    if ext in (".mp3",".wav"):
        import soundfile, sherpa_onnx
        from scipy.signal import resample_poly
        folder=Path(__file__).resolve().parents[4]/".run/gaia/asr"
        audio,rate=soundfile.read(stream,dtype="float32",always_2d=True)
        samples=resample_poly(audio.mean(axis=1),16000,rate)
        rec=sherpa_onnx.OfflineRecognizer.from_sense_voice(model=str(folder/"model.int8.onnx"),tokens=str(folder/"tokens.txt"),num_threads=2)
        parts=[]
        for pos in range(0,len(samples),400000):
            s=rec.create_stream()
            s.accept_waveform(16000,samples[pos:pos+400000])
            rec.decode_stream(s)
            parts.append(s.result.text)
        return "Automatic transcript: "+" ".join(parts)
    raise ValueError("unsupported file")
