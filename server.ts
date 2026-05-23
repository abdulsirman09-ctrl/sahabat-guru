import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '10mb' }));

// Lazy initializer for Google Gen AI client
let aiClient: GoogleGenAI | null = null;
function getGenAI() {
  if (!aiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not defined in environment secrets. Please set it in Settings > Secrets.");
    }
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return aiClient;
}

// API endpoint for generating Indonesian assessments
app.post("/api/generate", async (req, res) => {
  try {
    const {
      jenjang,
      namaGuru,
      namaSekolah,
      kelas,
      mapel,
      kurikulum,
      mainInput,
      proportionHotsLots,
      dominantLevel,
      stimulusBased,
      interdisciplinary,
      customDistribution
    } = req.body;

    if (!mainInput || mainInput.trim() === "") {
      return res.status(400).json({ error: "Input Capaian Pembelajaran atau Kompetensi Dasar harus diisi." });
    }

    const ai = getGenAI();

    // Compile specified question counts
    let totalExpected = 0;
    const itemsRequested: string[] = [];
    if (customDistribution) {
      Object.entries(customDistribution).forEach(([level, counts]: [string, any]) => {
        Object.entries(counts).forEach(([type, count]) => {
          const num = Number(count);
          if (num > 0) {
            totalExpected += num;
            itemsRequested.push(`${num} soal ${type.toUpperCase()} di Level ${level}`);
          }
        });
      });
    }

    // Default to a balanced 5-question bundle if no distribution is requested
    const countsMsg = itemsRequested.length > 0 
      ? `Buatlah tepat total ${totalExpected} soal dengan rincian berikut: ${itemsRequested.join(", ")}.`
      : `Buatlah tepat 5 soal dengan komposisi seimbang LOTS/MOTS/HOTS, dominan di Level ${dominantLevel || 'C3'} (Proporsi Kesulitan LOTS:HOTS = ${proportionHotsLots || 50}:${100 - (proportionHotsLots || 50)}).`;

    const cleanKurikulumName = kurikulum === "merdeka" ? "Kurikulum Merdeka" : 
                               kurikulum === "k13" ? "Kurikulum 2013 (K-13)" : 
                               kurikulum === "KBC" ? "Kurikulum Berbasis Kompetensi (KBK)" : "Kurikulum Hybrid / K-13 & Merdeka";

    const systemInstruction = `Anda adalah pakar kurikulum nasional Indonesia, penyusun naskah ujian atau asesmen standar tinggi (seperti asesmen nasional, ujian sekolah bersertifikat, AKM), dan edukator yang sangat empati. Tugas Anda adalah membantu guru merancang paket asesmen profesional berdasarkan deskripsi Kurikulum (${cleanKurikulumName}) dan Capaian Pembelajaran (CP) / Kompetensi Dasar (KD) yang diinput oleh guru.

PANDUAN PEDAGOGIS JALUR KOGNITIF (C1 - C6):
- C1 (Mengingat): Menyebutkan fakta, definisi spesifik, menghafal.
- C2 (Memahami): Menjelaskan makna, merangkum konsep, mengelompokkan.
- C3 (Mengaplikasikan): Memecahkan masalah konkrit, menghitung, menerapkan rumus di situasi baru.
- C4 (Menganalisis): Membedakan detail krisis, menelaah hubungan sebab-akibat, mendiagnosis fenomena.
- C5 (Mengevaluasi): Mengkritisi pernyataan, menilai kesimpulan dari data, membandingkan argumen.
- C6 (Mencipta): Mendesain solusi baru, menyusun rencana aksi kepedulian, merancang pola.

KETENTUAN MODEL GENERASI SOAL & VISUALISASI STIMULUS:
1. Pastikan setiap soal memiliki teks bernada humanis, relevan dengan dunia nyata, serta menyertakan empati atau isu lingkungan/kepedulian sosial jika relevan dengan materi ${mapel}.
2. Jika variabel 'stimulusBased' aktif, soal-soal harus menggunakan paragraf stimulus (studi kasus, cerita pendek, dialog dramatis, info data) terlebih dahulu sebelum pertanyaan.
3. KETENTUAN GAMBAR STIMULUS / OPSI VISUAL JIKA AKTIF:
   - Minimal ada 2 soal yang wajib menyertakan media gambar stimulus atau pilihan ganda visual.
   - Untuk setiap soal yang memiliki gambar, buat URL gambar menggunakan API Pollinations AI dengan deskripsi visual dalam bahasa Inggris, format snake_case, padat, mendalam, tanpa spasi, menggunakan format berikut:
     https://image.pollinations.ai/p/[deskripsi_gambar_dalam_english_dan_snake_case]?width=600&height=400&seed=[angka_acak_unik]
     Contoh untuk siklus air: https://image.pollinations.ai/p/water_cycle_infographic_for_elementary_school_clear_diagram?width=600&height=400&seed=1481
     Contoh untuk gotong royong: https://image.pollinations.ai/p/indonesian_children_cleaning_local_river_together_illustration_friendly?width=600&height=400&seed=2938
4. MATRIKS KISI-KISI:
   Setiap butir soal dalam modul harus dipetakan ke baris kisi-kisi dengan rincian materi esensial, indikator soal yang spesifik dan operasional ("Disajikan stimulus berupa..., peserta didik dapat..."), tingkat kognitif, bentuk soal, kunci jawaban, dan bobot nilai yang masuk akal (misal PG = 10, PGK = 15, Isian = 20, Uraian = 30).
5. TIPE SOAL:
   - PG: Pilihan Ganda (satu jawaban benar, opsi A, B, C, D atau E jika SMA).
   - PGK: Pilihan Ganda Kompleks (pilihan dengan kotak centang di mana pilihan benar bisa lebih dari satu, sertakan instruksi seperti "Pilihlah dua jawaban yang tepat!").
   - ISIAN: Isian Singkat (peserta didik mengisi satu frasa/kata mandiri).
   - URAIAN: Uraian/Essay (membutuhkan penjelasan konseptual tertulis, sertakan Kriteria/Rubrik Penilaian Skor penuh, separuh, dan nol).

Anda wajib menginstruksikan diri untuk mengeluarkan struktur data berformat JSON yang lengkap dan valid, sesuai schema yang diminta.`;

    const promptText = `
MATERI INPUT INFO:
- Jenjang Pendidikan: ${jenjang || "SD/MI"}
- Nama Guru Pengampu: ${namaGuru || "Abdul Siriman Sirih"}
- Nama Sekolah/Madrasah: ${namaSekolah || "MI Congko"}
- Tingkat Kelas: Kelas ${kelas || "IV"}
- Mata Pelajaran: ${mapel || "Ilmu Pengetahuan Alam dan Sosial (IPAS)"}
- Jenis Kurikulum: ${cleanKurikulumName}
- Sumber CP atau KD inputan: "${mainInput}"
- Stimulus-Based Setup: ${stimulusBased ? "YA (utamakan cerita/konteks nyata)" : "TIDAK (bebas/langsung)"}
- Isu Interdisipliner/Empati: ${interdisciplinary ? "YA (kemas cerita dengan isu kebaikan sosial, kelestarian bumi, saling menolong)" : "TIDAK"}

CONSTITUENCY JUMLAH SOAL YANG HARUS DIGENERATE:
${countsMsg}

Gunakan model 'gemini-3.5-flash'. Berikan response berupa JSON valid murni. Struktur JSON wajib mengikuti schema ini:

{
  "headerInfo": {
    "sekolah": "${namaSekolah || "MI Congko"}",
    "mapel": "${mapel || "IPAS"}",
    "kelas": "${kelas || "IV"}",
    "kurikulum": "${cleanKurikulumName}",
    "tahunAjaran": "2026/2027",
    "semester": "Ganjil / Genap",
    "guru": "${namaGuru || "Abdul Siriman Sirih"}"
  },
  "kisiKisi": [
    {
      "no": 1,
      "materi": "Mata rantai makanan di sawah",
      "atpOrKd": "Menganalisis hubungan antar makhluk hidup pada suatu ekosistem dalam bentuk jaring-jaring makanan.",
      "indikator": "Disajikan ilustrasi rantai makanan sawah yang terganggu, peserta didik dapat memprediksi dampak kepunahan salah satu konsumen.",
      "level": "C4",
      "bentuk": "PG",
      "kunci": "C",
      "bobot": 10
    }
  ],
  "soalList": [
    {
      "no": 1,
      "tipe": "PG", // PG, PGK, ISIAN, URAIAN
      "level": "C4",
      "pertanyaan": "Perhatikan cerita berikut! Di desa Congko, para petani mendapati populasi katak menurun drastis karena diburu liar. Efek apa yang paling mungkin terjadi pada tanaman padi dan belalang di sawah tersebut?",
      "gambar": "https://image.pollinations.ai/p/indonesian_rice_field_paddy_farm_sunny_illustration?width=600&height=400&seed=48324",
      "isOpsiGambar": false, // true jika pilihan jawabannya berupa URL visual
      "promptManualAi": "Detailed English prompt for high-quality generation: An Indonesian paddy field with yellow-green rice crops, high details, warm sunlight.",
      "opsi": [
        "Populasi belalang menurun dan padi melimpah",
        "Populasi belalang stabil dan padi hancur",
        "Populasi belalang melesat naik sehingga hasil panen padi menyusut parah",
        "Populasi belalang habis dimakan ular"
      ],
      "opsiBenar": [2], // array indeks dari opsi yang benar (misal 2 untuk opsi ketiga / C)
      "kunci": "C. Populasi belalang melesat naik sehingga hasil panen padi menyusut parah",
      "analisis": "Katak berperan sebagai predator belalang. Jika katak habis diburu, belalang tidak ada yang memangsa sehingga populasi belalang tumbuh tak terkendali dan memakan habis tanaman padi petani.",
      "rubrikPenilaian": "" // Isi jika essay/uraian
    }
  ],
  "analisisHotsLots": {
    "totalHots": 2,
    "totalLots": 3,
    "ringkasan": "Analisis distribusi kognitif menunjukkan asesmen ini seimbang dengan stimulasi pem pemikiran analitis yang memadai bagi murid kelas ${kelas}."
  }
}
`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: promptText,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        temperature: 0.3,
      }
    });

    const responseText = response.text;
    if (!responseText) {
      throw new Error("Model Gemini tidak mengembalikan teks jawaban.");
    }

    // Attempt to parse response
    let parsedData;
    try {
      parsedData = JSON.parse(responseText.trim());
    } catch (parseErr) {
      console.error("Failing response text was:", responseText);
      throw new Error("Gagal parsing JSON hasil generasi AI. Silakan coba generate lagi.");
    }

    return res.json(parsedData);

  } catch (error: any) {
    console.error("Generate Endpoint Error:", error);
    res.status(500).json({ error: error.message || "Terjadi kesalahan internal pada server." });
  }
});

// Configure Vite or Static Files depending on environment
async function setupViteOrStatic() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[AI-Exam Architect] Server is running on port ${PORT}`);
  });
}

setupViteOrStatic();
