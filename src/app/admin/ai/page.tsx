"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { Category, Product } from "@/types/database";
import { useToast } from "@/context/ToastContext";
import {
  Camera,
  Mic,
  Square,
  Sparkles,
  CheckCircle2,
  Loader2,
  Upload,
  Trash2,
  Package,
  ShoppingBag,
  Lock,
  ArrowRight,
  SwitchCamera,
  AlertCircle,
  Plus,
  Video,
  Layers,
  Image as ImageIcon,
  X,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

// ─── Types ─────────────────────────────────────────────────────────────────

interface AiDraftVariety {
  id?: string;
  name?: string;
  label: string;
  price: number;
  weight?: string | null;
  image_url?: string | null;
  is_in_stock?: boolean;
}

interface AiDraftProduct {
  name: string;
  category_id: string;
  price: number;
  weight: string;
  description: string;
  offer: string;
  image_url?: string | null;
  is_in_stock: boolean;
  varieties?: AiDraftVariety[];
}

interface AiProductEntry {
  action: "create" | "update";
  is_available_in_store: boolean;
  matched_product_id: string | null;
  summary: string;
  product: AiDraftProduct;
  // editable form state
  _formName: string;
  _formCategoryId: string;
  _formPrice: string;
  _formWeight: string;
  _formDescription: string;
  _formOffer: string;
  _formInStock: boolean;
  _formImageUrl: string;
  _formVarieties: AiDraftVariety[];
  _actionType: "create" | "update";
  _matchedProductId: string;
  _saving: boolean;
  _saved: boolean;
  _collapsed: boolean;
}

interface BulkPhotoItem {
  id: string;
  file: File;
  previewDataUrl: string;
  status: "pending" | "analyzing" | "uploading" | "ready" | "saving" | "saved" | "error";
  detectedName: string;
  suggestedFilename: string;
  matchedProductId: string;
  matchedVarietyId: string;
  confidence: "high" | "medium" | "low";
  uploadedUrl: string;
  errorMsg?: string;
}

const STORAGE_BUCKET = "KSN super store";

// ─── Image helpers ─────────────────────────────────────────────────────────

async function decodeImageSource(
  source: File | Blob
): Promise<CanvasImageSource & { width: number; height: number; close?: () => void }> {
  if (typeof window !== "undefined" && typeof window.createImageBitmap === "function") {
    try {
      const bitmap = await window.createImageBitmap(source);
      return bitmap;
    } catch {
      /* fall through */
    }
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(source);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Cannot decode image.")); };
    img.src = url;
  });
}

async function compressImageToDataUrl(source: HTMLVideoElement | File | Blob): Promise<string> {
  const canvas = document.createElement("canvas");
  const maxDim = 1200;
  let width = 0, height = 0;
  let imageSource: CanvasImageSource;
  let cleanupBitmap: (() => void) | null = null;

  if (source instanceof HTMLVideoElement) {
    width = source.videoWidth || 640;
    height = source.videoHeight || 480;
    imageSource = source;
  } else {
    const decoded = await decodeImageSource(source);
    width = decoded.width;
    height = decoded.height;
    imageSource = decoded;
    if (typeof decoded.close === "function") cleanupBitmap = () => decoded.close!();
  }

  if (width > maxDim || height > maxDim) {
    const ratio = Math.min(maxDim / width, maxDim / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);
  }

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) { if (cleanupBitmap) cleanupBitmap(); throw new Error("Canvas not supported"); }
  ctx.drawImage(imageSource, 0, 0, width, height);
  if (cleanupBitmap) cleanupBitmap();
  return canvas.toDataURL("image/jpeg", 0.88);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(",");
  const mimeMatch = header.match(/data:([^;]+);base64/);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ─── Main Component ────────────────────────────────────────────────────────

export default function AdminAiPage() {
  const { showToast } = useToast();

  // Auth
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [passcode, setPasscode] = useState("");
  const [authError, setAuthError] = useState("");

  // Store data
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  // ─── Media Mode: "photo" | "video" | "upload" | "record-video" | "bulk-photos" ──
  const [mediaMode, setMediaMode] = useState<"photo" | "video" | "upload" | "record-video" | "bulk-photos">("upload");

  // Bulk Photo Automation
  const bulkFileInputRef = useRef<HTMLInputElement | null>(null);
  const [bulkItems, setBulkItems] = useState<BulkPhotoItem[]>([]);
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  const [isBulkSaving, setIsBulkSaving] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });

  // Camera (photo mode)
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState("");
  const [capturedImage, setCapturedImage] = useState<string | null>(null);

  // Video file upload
  const videoFileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedVideo, setUploadedVideo] = useState<{ file: File; url: string; base64: string } | null>(null);
  const [videoError, setVideoError] = useState("");

  // Live video recording (webcam)
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedVideoChunksRef = useRef<Blob[]>([]);
  const videoRecordStreamRef = useRef<MediaStream | null>(null);
  const liveRecordVideoRef = useRef<HTMLVideoElement | null>(null);
  const videoTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [isVideoRecording, setIsVideoRecording] = useState(false);
  const [videoRecordingSeconds, setVideoRecordingSeconds] = useState(0);
  const [recordedVideo, setRecordedVideo] = useState<{ blob: Blob; url: string; base64: string } | null>(null);
  const [recordVideoError, setRecordVideoError] = useState("");
  const [recordFacingMode, setRecordFacingMode] = useState<"environment" | "user">("environment");

  // Upload photo file
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Microphone
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBase64, setAudioBase64] = useState<string | null>(null);
  const [audioMimeType, setAudioMimeType] = useState<string>("audio/webm");
  const [micError, setMicError] = useState("");

  // Text & AI
  const [textPrompt, setTextPrompt] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiError, setAiError] = useState("");
  const [transcript, setTranscript] = useState("");

  // Multi-product results
  const [productEntries, setProductEntries] = useState<AiProductEntry[]>([]);
  const [savedCount, setSavedCount] = useState(0);

  // Variety image upload helpers
  const productImgInputRef = useRef<HTMLInputElement | null>(null);
  const varietyImgInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetEntryIdx = useRef<number | null>(null);
  const uploadTargetVarietyIdx = useRef<number | null>(null);
  const [uploadingProductIdx, setUploadingProductIdx] = useState<number | null>(null);
  const [uploadingVarietyKey, setUploadingVarietyKey] = useState<string | null>(null);

  // ─── Auth & Data Fetch ──────────────────────────────────────────

  const fetchStoreData = useCallback(async () => {
    const [catRes, prodRes] = await Promise.all([
      supabase.from("categories").select("*").order("name"),
      supabase.from("products").select("*, varieties(*), categories(name, slug)").order("name"),
    ]);
    if (catRes.data) setCategories(catRes.data);
    if (prodRes.data) setProducts(prodRes.data as Product[]);
  }, []);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const res = await fetch("/api/admin/auth");
        const data = await res.json();
        if (data.authorized) { setIsAuthorized(true); fetchStoreData(); }
      } catch { /* not authorized */ }
      finally { setIsCheckingAuth(false); }
    };
    checkAuth();
  }, [fetchStoreData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    try {
      const res = await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (data.success) {
        if (typeof window !== "undefined") {
          localStorage.setItem("admin_auth", "true");
          localStorage.setItem("admin_product_auth", "true");
          sessionStorage.setItem("admin_auth", "true");
        }
        setIsAuthorized(true);
        fetchStoreData();
      } else {
        setAuthError(data.error || "Incorrect passcode.");
      }
    } catch { setAuthError("Authentication request failed."); }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/auth", { method: "DELETE" }).catch(() => {});
    if (typeof window !== "undefined") {
      localStorage.removeItem("admin_product_auth");
      localStorage.removeItem("admin_auth");
      sessionStorage.removeItem("admin_product_auth");
      sessionStorage.removeItem("admin_auth");
    }
    stopCamera();
    stopRecordVideoCamera();
    setIsAuthorized(false);
  };

  // ─── Camera ─────────────────────────────────────────────────────

  const stopCamera = () => {
    if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
    setIsCameraActive(false);
  };

  const startCamera = async (mode: "environment" | "user" = facingMode) => {
    setCameraError("");
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setIsCameraActive(true);
      setTimeout(() => { if (videoRef.current) videoRef.current.srcObject = stream; }, 50);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not access camera.";
      setCameraError(`Camera unavailable (${msg}). Use "Upload Photo" instead.`);
    }
  };

  const toggleFacingMode = () => {
    const nextMode = facingMode === "environment" ? "user" : "environment";
    setFacingMode(nextMode);
    if (isCameraActive) startCamera(nextMode);
  };

  const snapPhoto = async () => {
    if (!videoRef.current) return;
    try {
      const dataUrl = await compressImageToDataUrl(videoRef.current);
      setCapturedImage(dataUrl);
      stopCamera();
    } catch { setCameraError("Failed to capture snapshot."); }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError("");
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setCapturedImage(dataUrl);
    } catch { setCameraError("Failed to read selected image."); }
    finally { e.target.value = ""; }
  };

  // ─── Bulk Photo Automation Handlers ───────────────────────────────
  const handleBulkFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const newItems: BulkPhotoItem[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const previewDataUrl = await compressImageToDataUrl(file);
        const baseName = file.name.replace(/\.[^.]+$/, "");
        newItems.push({
          id: `bulk-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          previewDataUrl,
          status: "pending",
          detectedName: baseName,
          suggestedFilename: baseName,
          matchedProductId: "",
          matchedVarietyId: "",
          confidence: "medium",
          uploadedUrl: "",
        });
      } catch {
        // skip unreadable image
      }
    }

    if (newItems.length > 0) {
      setBulkItems((prev) => [...prev, ...newItems]);
      showToast({ type: "success", title: `Added ${newItems.length} photo(s) to queue!` });
    }
    e.target.value = "";
  };

  const updateBulkItem = (id: string, patch: Partial<BulkPhotoItem>) => {
    setBulkItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const handleProcessBulkPhotos = async () => {
    const pendingItems = bulkItems.filter((item) => item.status === "pending" || item.status === "error");
    if (pendingItems.length === 0) return;

    setIsBulkProcessing(true);
    setBulkProgress({ done: 0, total: pendingItems.length });

    const existingSummary = products.map((p) => ({
      id: p.id,
      name: p.name,
      weight: p.weight,
      varieties: p.varieties?.map((v) => ({
        id: v.id,
        name: v.name,
        label: v.label,
        weight: v.weight,
        price: v.price,
      })),
    }));

    let doneCount = 0;
    const batchSize = 3;

    for (let i = 0; i < pendingItems.length; i += batchSize) {
      const batch = pendingItems.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (item) => {
          try {
            updateBulkItem(item.id, { status: "analyzing", errorMsg: undefined });
            const res = await fetch("/api/admin/ai/bulk-photo", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                imageBase64: item.previewDataUrl,
                originalFilename: item.file.name,
                existingProducts: existingSummary,
              }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "AI match failed");

            updateBulkItem(item.id, {
              status: "ready",
              detectedName: data.detected_name || item.detectedName,
              matchedProductId: data.matched_product_id || "",
              matchedVarietyId: data.matched_variety_id || "",
              confidence: data.confidence || "medium",
            });
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : "Failed";
            updateBulkItem(item.id, { status: "error", errorMsg: msg });
          } finally {
            doneCount += 1;
            setBulkProgress({ done: doneCount, total: pendingItems.length });
          }
        })
      );
    }

    setIsBulkProcessing(false);
    showToast({ type: "success", title: "AI matching complete! Edit image names if needed, then click Save." });
  };

  const saveSingleBulkPhoto = async (item: BulkPhotoItem): Promise<boolean> => {
    if (!item.matchedProductId) return false;
    updateBulkItem(item.id, { status: "uploading", errorMsg: undefined });
    try {
      let finalUrl = item.uploadedUrl;
      if (!finalUrl) {
        const rawName = (item.suggestedFilename || item.detectedName || "product").trim();
        const cleanSlug = rawName
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 80) || `product-${Date.now()}`;
        const filePath = `ai-uploads/${cleanSlug}.jpg`;
        const blob = dataUrlToBlob(item.previewDataUrl);
        const { error: uploadErr } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(filePath, blob, { contentType: "image/jpeg", upsert: true });

        if (uploadErr) throw new Error(uploadErr.message || "Bucket upload failed");

        const { data: pubData } = supabase.storage
          .from(STORAGE_BUCKET)
          .getPublicUrl(filePath);
        finalUrl = pubData.publicUrl;
      }

      updateBulkItem(item.id, { status: "saving", uploadedUrl: finalUrl });

      if (item.matchedVarietyId) {
        const { error: vErr } = await supabase
          .from("varieties")
          .update({ image_url: finalUrl })
          .eq("id", item.matchedVarietyId);
        if (vErr) throw new Error(vErr.message);
      } else {
        const { error: pErr } = await supabase
          .from("products")
          .update({ image_url: finalUrl })
          .eq("id", item.matchedProductId);
        if (pErr) throw new Error(pErr.message);
      }
      updateBulkItem(item.id, { status: "saved", uploadedUrl: finalUrl });
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to save";
      updateBulkItem(item.id, { status: "error", errorMsg: msg });
      return false;
    }
  };

  const handleSaveAllBulkPhotos = async () => {
    const readyItems = bulkItems.filter(
      (item) => (item.status === "ready" || item.status === "pending") && item.matchedProductId
    );
    if (readyItems.length === 0) {
      showToast({ type: "error", title: "No matched ready photos to save." });
      return;
    }

    setIsBulkSaving(true);
    let savedCount = 0;
    for (const item of readyItems) {
      const ok = await saveSingleBulkPhoto(item);
      if (ok) savedCount += 1;
    }
    await fetchStoreData();
    setIsBulkSaving(false);
    showToast({ type: "success", title: `Saved ${savedCount} product photo(s) to store!` });
  };

  // ─── Video File Upload ──────────────────────────────────────────

  const handleVideoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVideoError("");

    // Validate size (max 20MB for Gemini inline data)
    if (file.size > 20 * 1024 * 1024) {
      setVideoError("Video is too large (max 20MB). Please trim it or use a shorter clip.");
      e.target.value = "";
      return;
    }

    try {
      const url = URL.createObjectURL(file);
      showToast({ type: "success", title: `Video loaded: ${file.name} (${(file.size / 1024 / 1024).toFixed(1)}MB)` });
      const base64 = await blobToDataUrl(file);
      setUploadedVideo({ file, url, base64 });
    } catch { setVideoError("Failed to load video file."); }
    finally { e.target.value = ""; }
  };

  const clearVideo = () => {
    if (uploadedVideo) URL.revokeObjectURL(uploadedVideo.url);
    setUploadedVideo(null);
  };

  // ─── Record Video (Live Webcam Inside Website) ───────────────────

  const [isRecordCameraActive, setIsRecordCameraActive] = useState(false);

  const stopRecordVideoCamera = () => {
    if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
    if (videoRecorderRef.current && videoRecorderRef.current.state !== "inactive") {
      try { videoRecorderRef.current.stop(); } catch { /* ignore */ }
    }
    if (videoRecordStreamRef.current) {
      videoRecordStreamRef.current.getTracks().forEach((t) => t.stop());
      videoRecordStreamRef.current = null;
    }
    setIsVideoRecording(false);
    setIsRecordCameraActive(false);
  };

  const startRecordVideoCamera = async (mode: "environment" | "user" = recordFacingMode) => {
    setRecordVideoError("");
    stopRecordVideoCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      videoRecordStreamRef.current = stream;
      setIsRecordCameraActive(true);
      setTimeout(() => {
        if (liveRecordVideoRef.current) liveRecordVideoRef.current.srcObject = stream;
      }, 50);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not access camera/mic for video.";
      setRecordVideoError(`Camera unavailable (${msg}). Try "Upload Video" instead.`);
    }
  };

  const toggleRecordFacingMode = () => {
    const nextMode = recordFacingMode === "environment" ? "user" : "environment";
    setRecordFacingMode(nextMode);
    if (isRecordCameraActive && !isVideoRecording) {
      startRecordVideoCamera(nextMode);
    }
  };

  const startVideoRecording = () => {
    if (!videoRecordStreamRef.current) return;
    setRecordVideoError("");
    try {
      const preferredTypes = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4",
      ];
      const supportedType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "";
      const recorder = supportedType
        ? new MediaRecorder(videoRecordStreamRef.current, { mimeType: supportedType })
        : new MediaRecorder(videoRecordStreamRef.current);

      recordedVideoChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedVideoChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const mime = recorder.mimeType || "video/webm";
        const blob = new Blob(recordedVideoChunksRef.current, { type: mime });
        if (blob.size > 20 * 1024 * 1024) {
          setRecordVideoError("Recorded video exceeds 20MB limit. Please record a shorter clip.");
          return;
        }
        const url = URL.createObjectURL(blob);
        const base64 = await blobToDataUrl(blob);
        setRecordedVideo({ blob, url, base64 });
        showToast({ type: "success", title: `Video recorded (${(blob.size / 1024 / 1024).toFixed(1)}MB)!` });
        stopRecordVideoCamera();
      };

      videoRecorderRef.current = recorder;
      recorder.start(1000);
      setIsVideoRecording(true);
      setVideoRecordingSeconds(0);
      if (videoTimerRef.current) clearInterval(videoTimerRef.current);
      videoTimerRef.current = setInterval(() => {
        setVideoRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to start recording.";
      setRecordVideoError(msg);
    }
  };

  const stopVideoRecording = () => {
    if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
    if (videoRecorderRef.current && videoRecorderRef.current.state !== "inactive") {
      videoRecorderRef.current.stop();
    }
    setIsVideoRecording(false);
  };

  const clearRecordedVideo = () => {
    if (recordedVideo) URL.revokeObjectURL(recordedVideo.url);
    setRecordedVideo(null);
    setVideoRecordingSeconds(0);
  };

  // ─── Microphone ─────────────────────────────────────────────────

  const startRecording = async () => {
    setMicError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const supportedType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "";
      const recorder = supportedType ? new MediaRecorder(stream, { mimeType: supportedType }) : new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size > 0) audioChunksRef.current.push(event.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = recorder.mimeType || "audio/webm";
        const blob = new Blob(audioChunksRef.current, { type: mime });
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        setAudioUrl(URL.createObjectURL(blob));
        setAudioMimeType(mime.split(";")[0]);
        const dataUrl = await blobToDataUrl(blob);
        setAudioBase64(dataUrl);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Microphone unavailable.";
      setMicError(`Mic error (${msg}). Type your instruction instead.`);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) { mediaRecorderRef.current.stop(); setIsRecording(false); }
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  };

  const clearAudio = () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null);
    setAudioBase64(null);
    setRecordingSeconds(0);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
      if (videoRecordStreamRef.current) videoRecordStreamRef.current.getTracks().forEach((t) => t.stop());
      if (timerRef.current) clearInterval(timerRef.current);
      if (videoTimerRef.current) clearInterval(videoTimerRef.current);
    };
  }, []);

  // ─── Entry helpers ───────────────────────────────────────────────

  const updateEntry = (idx: number, patch: Partial<AiProductEntry>) => {
    setProductEntries((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const updateEntryVariety = (eIdx: number, vIdx: number, field: keyof AiDraftVariety, value: string | number | boolean) => {
    setProductEntries((prev) => {
      const next = [...prev];
      const vars = [...(next[eIdx]._formVarieties || [])];
      vars[vIdx] = { ...vars[vIdx], [field]: value };
      next[eIdx] = { ...next[eIdx], _formVarieties: vars };
      return next;
    });
  };

  const addEntryVariety = (eIdx: number) => {
    setProductEntries((prev) => {
      const next = [...prev];
      next[eIdx] = {
        ...next[eIdx],
        _formVarieties: [
          ...(next[eIdx]._formVarieties || []),
          { id: `new-${Date.now()}`, name: next[eIdx]._formName, label: "", weight: "", price: Number(next[eIdx]._formPrice) || 0, image_url: "", is_in_stock: true },
        ],
      };
      return next;
    });
  };

  const removeEntryVariety = (eIdx: number, vIdx: number) => {
    setProductEntries((prev) => {
      const next = [...prev];
      next[eIdx] = { ...next[eIdx], _formVarieties: next[eIdx]._formVarieties.filter((_, i) => i !== vIdx) };
      return next;
    });
  };

  // ─── Build entry from API data ──────────────────────────────────

  const buildEntry = useCallback(
    (
      raw: {
        action: string;
        is_available_in_store: boolean;
        matched_product_id: string | null;
        summary: string;
        product: AiDraftProduct;
      },
      capturedImg: string | null
    ): AiProductEntry => {
      const matchedId = raw.matched_product_id || "";
      const existing = matchedId ? products.find((p) => p.id === matchedId) : null;
      const p = raw.product;

      let vars: AiDraftVariety[] = [];
      if (p.varieties && p.varieties.length > 0) {
        vars = p.varieties.map((v) => ({
          id: v.id,
          name: v.name || p.name || "",
          label: v.label || v.weight || v.name || "",
          weight: v.weight || "",
          price: v.price,
          image_url: v.image_url || "",
          is_in_stock: v.is_in_stock !== false,
        }));
      } else if (existing?.varieties && existing.varieties.length > 0) {
        vars = existing.varieties.map((v) => ({
          id: v.id,
          name: v.name || existing.name || "",
          label: v.label || v.weight || v.name || "",
          weight: v.weight || "",
          price: v.price,
          image_url: v.image_url || "",
          is_in_stock: v.is_in_stock !== false,
        }));
      }

      return {
        action: (raw.action === "update" ? "update" : "create") as "create" | "update",
        is_available_in_store: Boolean(raw.is_available_in_store),
        matched_product_id: matchedId || null,
        summary: raw.summary || "",
        product: p,
        _formName: p.name || existing?.name || "",
        _formCategoryId: p.category_id || existing?.category_id || categories[0]?.id || "",
        _formPrice: p.price ? String(p.price) : existing ? String(existing.price) : "",
        _formWeight: p.weight || existing?.weight || "",
        _formDescription: p.description || existing?.description || "",
        _formOffer: p.offer || existing?.offer || "",
        _formInStock: p.is_in_stock ?? existing?.is_in_stock ?? true,
        _formImageUrl: p.image_url || existing?.image_url || capturedImg || "",
        _formVarieties: vars,
        _actionType: (raw.action === "update" ? "update" : "create") as "create" | "update",
        _matchedProductId: matchedId,
        _saving: false,
        _saved: false,
        _collapsed: false,
      };
    },
    [products, categories]
  );

  // ─── Ask Dude (Analyze) ──────────────────────────────────────────

  const handleAnalyze = async () => {
    let imageToSend: string | null = capturedImage;

    // Auto-snap from live camera if still active
    if (!imageToSend && isCameraActive && videoRef.current) {
      try {
        imageToSend = await compressImageToDataUrl(videoRef.current);
        setCapturedImage(imageToSend);
      } catch { /* continue */ }
    }

    const activeVideoBase64 = uploadedVideo?.base64 || recordedVideo?.base64 || null;
    const activeVideoMimeType = uploadedVideo?.file.type || recordedVideo?.blob.type || "video/webm";
    const hasVideo = Boolean(activeVideoBase64);
    const hasImage = Boolean(imageToSend);
    const hasAudio = Boolean(audioBase64);
    const hasText = Boolean(textPrompt.trim());

    if (!hasImage && !hasVideo && !hasAudio && !hasText) {
      setAiError("Please upload a photo/video, take a photo, record a video, record your voice, or type a note first.");
      return;
    }

    setAiError("");
    setIsAnalyzing(true);
    setSavedCount(0);

    try {
      const res = await fetch("/api/admin/ai/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: imageToSend,
          videoBase64: activeVideoBase64,
          videoMimeType: activeVideoMimeType,
          audioBase64,
          audioMimeType,
          textPrompt,
          categories: categories.map((c) => ({ id: c.id, name: c.name })),
          existingProducts: products.map((p) => ({
            id: p.id,
            name: p.name,
            price: p.price,
            weight: p.weight,
            category_id: p.category_id,
            is_in_stock: p.is_in_stock,
            varieties: p.varieties?.map((v) => ({
              id: v.id,
              name: v.name,
              label: v.label,
              weight: v.weight,
              price: v.price,
              image_url: v.image_url,
              is_in_stock: v.is_in_stock,
            })),
          })),
        }),
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let json: any;
      try {
        json = await res.json();
      } catch {
        const text = await res.text().catch(() => "");
        throw new Error(
          res.status === 413
            ? "File or payload is too large for the server. Try a smaller photo or voice clip."
            : res.status === 504 || res.status === 408
            ? "Server timed out processing the request. Please try again."
            : text || `Server error (${res.status} ${res.statusText || "Empty response"}). Please try again.`
        );
      }

      if (!res.ok || !json.success || !json.data) throw new Error(json.error || "Failed to analyze with Dude AI.");

      const rawProducts = json.data.products;
      const t = json.data.transcript || "";
      setTranscript(t);

      if (!Array.isArray(rawProducts) || rawProducts.length === 0) {
        setAiError("Dude couldn't detect any products. Try a clearer photo or type the product name.");
        return;
      }

      const entries = rawProducts.map((raw) => buildEntry(raw, imageToSend));
      setProductEntries(entries);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Analysis failed.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  // ─── Save single entry ───────────────────────────────────────────

  const handleSaveEntry = async (eIdx: number) => {
    const e = productEntries[eIdx];
    if (!e._formName.trim()) { showToast({ type: "error", title: "Product name is required." }); return; }
    if (!e._formCategoryId) { showToast({ type: "error", title: "Please select a category." }); return; }
    const numericPrice = Number(e._formPrice);
    if (Number.isNaN(numericPrice) || numericPrice < 0) { showToast({ type: "error", title: "Please enter a valid price." }); return; }

    updateEntry(eIdx, { _saving: true });

    try {
      // 1. Upload product image if captured
      let uploadedImageUrl: string | undefined = e._formImageUrl?.startsWith("http") ? e._formImageUrl : undefined;
      const capturedForEntry = eIdx === 0 ? capturedImage : null; // main captured image applies to first entry
      if (capturedForEntry && !uploadedImageUrl) {
        const blob = dataUrlToBlob(capturedForEntry);
        const safeName = e._formName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
        const filePath = `ai-uploads/${Date.now()}-${safeName || "product"}.jpg`;
        const { error: uploadErr } = await supabase.storage.from(STORAGE_BUCKET).upload(filePath, blob, { contentType: "image/jpeg", upsert: false });
        if (!uploadErr) {
          const { data: pubData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(filePath);
          uploadedImageUrl = pubData.publicUrl;
        }
      }

      let savedProductId = e._matchedProductId;

      // 2. Insert or Update product
      if (e._actionType === "update" && e._matchedProductId) {
        const updatePayload: Record<string, unknown> = {
          name: e._formName.trim(),
          category_id: e._formCategoryId,
          price: numericPrice,
          weight: e._formWeight.trim() || null,
          description: e._formDescription.trim() || null,
          is_in_stock: e._formInStock,
          offer: e._formOffer.trim() || null,
        };
        if (uploadedImageUrl) updatePayload.image_url = uploadedImageUrl;

        let { error: updateErr } = await supabase.from("products").update(updatePayload).eq("id", e._matchedProductId);
        if (updateErr?.message?.toLowerCase().includes("offer")) {
          delete updatePayload.offer;
          updateErr = (await supabase.from("products").update(updatePayload).eq("id", e._matchedProductId)).error;
        }
        if (updateErr) throw updateErr;
      } else {
        const insertPayload: Record<string, unknown> = {
          name: e._formName.trim(),
          category_id: e._formCategoryId,
          price: numericPrice,
          weight: e._formWeight.trim() || null,
          description: e._formDescription.trim() || null,
          image_url: uploadedImageUrl || null,
          is_in_stock: e._formInStock,
          offer: e._formOffer.trim() || null,
        };
        let res = await supabase.from("products").insert(insertPayload).select().single();
        if (res.error?.message?.toLowerCase().includes("offer")) {
          delete insertPayload.offer;
          res = await supabase.from("products").insert(insertPayload).select().single();
        }
        if (res.error) throw res.error;
        savedProductId = res.data?.id;
      }

      // 3. Save varieties
      if (savedProductId && e._formVarieties.length > 0) {
        for (const v of e._formVarieties) {
          let varImg = v.image_url?.startsWith("http") ? v.image_url : null;
          if (v.image_url?.startsWith("data:")) {
            try {
              const vBlob = dataUrlToBlob(v.image_url);
              const safeVar = (v.name || v.label || "var").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30);
              const varPath = `ai-uploads/varieties/${Date.now()}-${safeVar}.jpg`;
              const { error: vUpErr } = await supabase.storage.from(STORAGE_BUCKET).upload(varPath, vBlob, { contentType: "image/jpeg", upsert: false });
              if (!vUpErr) { const { data: vPub } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(varPath); varImg = vPub.publicUrl; }
            } catch { /* skip */ }
          }

          const varPayload: Record<string, unknown> = {
            product_id: savedProductId,
            name: v.name?.trim() || v.label?.trim() || e._formName.trim() || "Standard",
            label: v.label?.trim() || v.weight?.trim() || v.name?.trim() || "Standard",
            price: Number(v.price) || 0,
            weight: v.weight?.trim() || v.label?.trim() || null,
            image_url: varImg,
            is_in_stock: v.is_in_stock !== false,
          };

          if (!v.id || v.id.startsWith("new-")) {
            let { error: insErr } = await supabase.from("varieties").insert(varPayload);
            if (insErr?.message?.includes("is_in_stock")) { delete varPayload.is_in_stock; insErr = (await supabase.from("varieties").insert(varPayload)).error; }
            if (insErr?.message?.includes("image_url")) { delete varPayload.image_url; insErr = (await supabase.from("varieties").insert(varPayload)).error; }
            if (insErr?.message?.includes("weight")) { delete varPayload.weight; await supabase.from("varieties").insert(varPayload); }
          } else {
            delete varPayload.product_id;
            let { error: updErr } = await supabase.from("varieties").update(varPayload).eq("id", v.id);
            if (updErr?.message?.includes("is_in_stock")) { delete varPayload.is_in_stock; updErr = (await supabase.from("varieties").update(varPayload).eq("id", v.id)).error; }
            if (updErr?.message?.includes("image_url")) { delete varPayload.image_url; updErr = (await supabase.from("varieties").update(varPayload).eq("id", v.id)).error; }
            if (updErr?.message?.includes("weight")) { delete varPayload.weight; await supabase.from("varieties").update(varPayload).eq("id", v.id); }
          }
        }
      }

      showToast({ type: "success", title: `✅ Saved "${e._formName.trim()}" (${e._formVarieties.length} varieties)!` });
      updateEntry(eIdx, { _saving: false, _saved: true, _collapsed: true });
      setSavedCount((n) => n + 1);
      await fetchStoreData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save product.";
      showToast({ type: "error", title: msg });
      updateEntry(eIdx, { _saving: false });
    }
  };

  // ─── Variety image upload helpers ───────────────────────────────

  const triggerProductImgUpload = (eIdx: number) => {
    uploadTargetEntryIdx.current = eIdx;
    uploadTargetVarietyIdx.current = null;
    productImgInputRef.current?.click();
  };

  const triggerVarietyImgUpload = (eIdx: number, vIdx: number) => {
    uploadTargetEntryIdx.current = eIdx;
    uploadTargetVarietyIdx.current = vIdx;
    varietyImgInputRef.current?.click();
  };

  const handleProductImgFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const eIdx = uploadTargetEntryIdx.current;
    if (!file || eIdx === null) { e.target.value = ""; return; }
    setUploadingProductIdx(eIdx);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      updateEntry(eIdx, { _formImageUrl: dataUrl });
    } catch { showToast({ type: "error", title: "Failed to read product image." }); }
    finally { setUploadingProductIdx(null); uploadTargetEntryIdx.current = null; e.target.value = ""; }
  };

  const handleVarietyImgFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const eIdx = uploadTargetEntryIdx.current;
    const vIdx = uploadTargetVarietyIdx.current;
    if (!file || eIdx === null || vIdx === null) { e.target.value = ""; return; }
    setUploadingVarietyKey(`${eIdx}-${vIdx}`);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      updateEntryVariety(eIdx, vIdx, "image_url", dataUrl);
    } catch { showToast({ type: "error", title: "Failed to read variety image." }); }
    finally { setUploadingVarietyKey(null); uploadTargetEntryIdx.current = null; uploadTargetVarietyIdx.current = null; e.target.value = ""; }
  };

  // ─── Render: Loading / Login ──────────────────────────────────

  if (isCheckingAuth) {
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-gray-500" />
      </main>
    );
  }

  if (!isAuthorized) {
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl shadow-xl border border-gray-100 max-w-md w-full p-8">
          <div className="w-14 h-14 bg-gradient-to-br from-violet-600 to-indigo-600 rounded-2xl flex items-center justify-center mb-6 shadow-md">
            <Lock className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-2xl font-extrabold text-gray-900 mb-2">Dude AI — Admin Only</h1>
          <p className="text-sm text-gray-500 mb-6">Enter your KSN Super Store admin passcode to use Dude AI.</p>
          <form onSubmit={handleLogin} className="space-y-4">
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter admin passcode"
              className="w-full px-4 py-3.5 rounded-xl border border-gray-200 focus:border-indigo-500 outline-none text-lg tracking-widest text-center"
              autoFocus
            />
            {authError && <p className="text-sm text-red-600 font-medium text-center">{authError}</p>}
            <button type="submit" className="w-full py-3.5 bg-black text-white rounded-xl font-bold hover:bg-gray-800 transition-colors">
              Unlock Dude AI
            </button>
          </form>
        </div>
      </main>
    );
  }

  // ─── Render: Main Workspace ────────────────────────────────────

  return (
    <main className="min-h-screen bg-gray-50 py-6 md:py-10">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">

        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-bold mb-2">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Dude AI — Multi-Product Scanner</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight">Show & Speak Product Manager</h1>
            <p className="text-sm text-gray-500 mt-1">Show 50+ products at once — Dude detects all of them from one photo or video.</p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Link href="/admin/products" className="px-4 py-2.5 bg-white border border-gray-200 rounded-xl font-bold text-gray-700 hover:bg-gray-50 text-sm flex items-center gap-1.5 shadow-sm">
              <Package className="w-4 h-4" /><span>Products</span>
            </Link>
            <Link href="/admin/orders" className="px-4 py-2.5 bg-white border border-gray-200 rounded-xl font-bold text-gray-700 hover:bg-gray-50 text-sm flex items-center gap-1.5 shadow-sm">
              <ShoppingBag className="w-4 h-4" /><span>Orders</span>
            </Link>
            <button onClick={handleLogout} className="px-4 py-2.5 bg-red-50 border border-red-200 text-red-600 rounded-xl font-bold hover:bg-red-100 text-sm shadow-sm">
              🔒 Logout
            </button>
          </div>
        </div>

        {savedCount > 0 && (
          <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <p className="text-sm font-semibold text-emerald-900">
              {savedCount} product{savedCount > 1 ? "s" : ""} saved to KSN Super Store! Remaining: {productEntries.filter((e) => !e._saved).length}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

          {/* ─── Left: Input Controls ─────────────────────────── */}
          <div className="lg:col-span-5 space-y-5">

            {/* Media Mode Selector — 3 buttons */}
            <section className="bg-white rounded-3xl border border-gray-100 shadow-sm p-5">
              <h2 className="font-bold text-gray-900 mb-3 flex items-center gap-2">
                <Camera className="w-5 h-5 text-indigo-600" />
                <span>1. Product Photo / Video</span>
              </h2>

              {/* 5 media mode buttons */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4">
                <button
                  type="button"
                  onClick={() => { setMediaMode("upload"); stopCamera(); stopRecordVideoCamera(); }}
                  className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 font-bold text-xs transition-all ${
                    mediaMode === "upload" ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-gray-200 text-gray-600 hover:border-gray-300"
                  }`}
                >
                  <Upload className="w-5 h-5" />
                  <span>Upload Photo</span>
                  <span className="text-[9px] font-normal text-gray-400">JPG / PNG / AVIF</span>
                </button>

                <button
                  type="button"
                  onClick={() => { setMediaMode("bulk-photos"); stopCamera(); stopRecordVideoCamera(); }}
                  className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 font-bold text-xs transition-all ${
                    mediaMode === "bulk-photos" ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-gray-200 text-gray-600 hover:border-gray-300"
                  }`}
                >
                  <Layers className="w-5 h-5 text-emerald-600" />
                  <span>Bulk Photos</span>
                  <span className="text-[9px] font-normal text-gray-400">100+ Auto Match</span>
                </button>

                <button
                  type="button"
                  onClick={() => { setMediaMode("photo"); stopRecordVideoCamera(); if (mediaMode !== "photo") startCamera(); }}
                  className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 font-bold text-xs transition-all ${
                    mediaMode === "photo" ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-gray-200 text-gray-600 hover:border-gray-300"
                  }`}
                >
                  <Camera className="w-5 h-5" />
                  <span>Take Photo</span>
                  <span className="text-[9px] font-normal text-gray-400">Live snap</span>
                </button>

                <button
                  type="button"
                  onClick={() => { setMediaMode("record-video"); stopCamera(); if (mediaMode !== "record-video") startRecordVideoCamera(); }}
                  className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 font-bold text-xs transition-all ${
                    mediaMode === "record-video" ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-gray-200 text-gray-600 hover:border-gray-300"
                  }`}
                >
                  <Video className="w-5 h-5 text-red-500" />
                  <span>Record Video</span>
                  <span className="text-[9px] font-normal text-gray-400">Live inside website</span>
                </button>

                <button
                  type="button"
                  onClick={() => { setMediaMode("video"); stopCamera(); stopRecordVideoCamera(); }}
                  className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 font-bold text-xs transition-all ${
                    mediaMode === "video" ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-gray-200 text-gray-600 hover:border-gray-300"
                  }`}
                >
                  <Upload className="w-5 h-5" />
                  <span>Upload Video</span>
                  <span className="text-[9px] font-normal text-gray-400">MP4 / MOV / WebM</span>
                </button>
              </div>

              {/* ── Bulk Auto-Photo Match mode ── */}
              {mediaMode === "bulk-photos" && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => bulkFileInputRef.current?.click()}
                    className="w-full py-8 px-4 rounded-2xl border-2 border-dashed border-emerald-300 hover:border-emerald-500 flex flex-col items-center justify-center gap-2 text-emerald-700 bg-emerald-50/50 hover:bg-emerald-50 transition-colors cursor-pointer"
                  >
                    <Layers className="w-8 h-8 text-emerald-600" />
                    <span className="text-sm font-extrabold">Select 10, 50, or 100+ Product Photos</span>
                    <span className="text-xs text-emerald-600">
                      Dude auto-names, uploads to Supabase bucket &amp; matches each product!
                    </span>
                  </button>

                  {bulkItems.length > 0 && (
                    <div className="flex items-center justify-between gap-2 bg-gray-50 p-3 rounded-xl border border-gray-200">
                      <span className="text-xs font-bold text-gray-700">
                        {bulkItems.length} photo(s) queued •{" "}
                        {bulkItems.filter((i) => i.status === "ready").length} ready •{" "}
                        {bulkItems.filter((i) => i.status === "saved").length} saved
                      </span>
                      <button
                        type="button"
                        onClick={() => setBulkItems([])}
                        disabled={isBulkProcessing || isBulkSaving}
                        className="text-xs font-bold text-red-500 hover:text-red-700 disabled:opacity-40"
                      >
                        Clear Queue
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleProcessBulkPhotos}
                    disabled={isBulkProcessing || bulkItems.filter((i) => i.status === "pending" || i.status === "error").length === 0}
                    className="w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
                  >
                    {isBulkProcessing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          Processing {bulkProgress.done} / {bulkProgress.total} photos...
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>Scan &amp; Match Products (AI)</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* ── Upload Photo mode ── */}
              {mediaMode === "upload" && (
                <div>
                  {capturedImage ? (
                    <div className="relative rounded-2xl overflow-hidden bg-gray-100 aspect-[4/3] mb-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={capturedImage} alt="Uploaded" className="w-full h-full object-contain" />
                      <button
                        type="button"
                        onClick={() => setCapturedImage(null)}
                        className="absolute top-2 right-2 w-7 h-7 bg-black/60 hover:bg-black text-white rounded-full flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full aspect-[4/3] rounded-2xl border-2 border-dashed border-gray-300 hover:border-indigo-400 flex flex-col items-center justify-center gap-2 text-gray-400 hover:text-indigo-500 bg-gray-50 transition-colors"
                    >
                      <Upload className="w-8 h-8" />
                      <span className="text-sm font-semibold">Click to upload photo</span>
                      <span className="text-xs">JPG, PNG, AVIF, WebP supported</span>
                    </button>
                  )}
                  <p className="text-xs text-gray-400 mt-1 text-center">
                    💡 Show multiple products (salt, biscuit, etc.) in one photo — Dude will detect them all!
                  </p>
                </div>
              )}

              {/* ── Take Photo mode (Live Camera) ── */}
              {mediaMode === "photo" && (
                <div>
                  <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] mb-2">
                    {isCameraActive ? (
                      <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                    ) : capturedImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={capturedImage} alt="Captured" className="w-full h-full object-contain bg-gray-100" />
                    ) : (
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-400 gap-2">
                        <Camera className="w-10 h-10 opacity-50" />
                        <span className="text-xs">Camera not started</span>
                      </div>
                    )}
                    {isCameraActive && (
                      <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-red-600/90 text-white text-[10px] font-extrabold flex items-center gap-1 shadow-md">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                        <span>LIVE</span>
                      </div>
                    )}
                  </div>

                  <div className="flex gap-2">
                    {!isCameraActive ? (
                      <button
                        type="button"
                        onClick={() => startCamera()}
                        className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5"
                      >
                        <Camera className="w-4 h-4" />Start Camera
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={snapPhoto}
                          className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm"
                        >
                          <Camera className="w-4 h-4" />📸 Snap Photo
                        </button>
                        <button
                          type="button"
                          onClick={toggleFacingMode}
                          className="px-3 py-2.5 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-semibold text-gray-600 flex items-center gap-1"
                        >
                          <SwitchCamera className="w-4 h-4" />Flip
                        </button>
                        <button
                          type="button"
                          onClick={stopCamera}
                          className="px-3 py-2.5 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-semibold text-gray-600"
                        >
                          Stop
                        </button>
                      </>
                    )}
                    {capturedImage && (
                      <button
                        type="button"
                        onClick={() => setCapturedImage(null)}
                        className="px-3 py-2.5 bg-red-50 hover:bg-red-100 text-red-500 rounded-xl text-xs font-semibold"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {cameraError && <p className="mt-2 text-xs text-amber-700 bg-amber-50 p-2.5 rounded-xl">{cameraError}</p>}
                </div>
              )}

              {/* ── Record Video mode (Live Webcam Inside Website) ── */}
              {mediaMode === "record-video" && (
                <div>
                  <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] mb-2">
                    {recordedVideo ? (
                      <video src={recordedVideo.url} controls className="w-full h-full object-contain" />
                    ) : isRecordCameraActive ? (
                      <video ref={liveRecordVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                    ) : (
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-400 gap-2">
                        <Video className="w-10 h-10 opacity-50" />
                        <span className="text-xs">Camera not started</span>
                      </div>
                    )}

                    {isVideoRecording && (
                      <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-red-600/90 text-white text-[10px] font-extrabold flex items-center gap-1.5 shadow-md animate-pulse">
                        <span className="w-2 h-2 rounded-full bg-white" />
                        <span>REC {videoRecordingSeconds}s</span>
                      </div>
                    )}
                  </div>

                  <div className="flex gap-2">
                    {!recordedVideo ? (
                      !isRecordCameraActive ? (
                        <button
                          type="button"
                          onClick={() => startRecordVideoCamera()}
                          className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5"
                        >
                          <Video className="w-4 h-4" />Start Camera
                        </button>
                      ) : (
                        <>
                          {!isVideoRecording ? (
                            <button
                              type="button"
                              onClick={startVideoRecording}
                              className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm"
                            >
                              <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping" />
                              <span>🔴 Record Video</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={stopVideoRecording}
                              className="flex-1 py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm"
                            >
                              <Square className="w-3.5 h-3.5 fill-current" />
                              <span>⏹ Stop Recording ({videoRecordingSeconds}s)</span>
                            </button>
                          )}
                          {!isVideoRecording && (
                            <>
                              <button
                                type="button"
                                onClick={toggleRecordFacingMode}
                                className="px-3 py-2.5 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-semibold text-gray-600 flex items-center gap-1"
                              >
                                <SwitchCamera className="w-4 h-4" />Flip
                              </button>
                              <button
                                type="button"
                                onClick={stopRecordVideoCamera}
                                className="px-3 py-2.5 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-semibold text-gray-600"
                              >
                                Stop
                              </button>
                            </>
                          )}
                        </>
                      )
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            clearRecordedVideo();
                            startRecordVideoCamera();
                          }}
                          className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5"
                        >
                          <Video className="w-4 h-4" />Record Again
                        </button>
                        <button
                          type="button"
                          onClick={clearRecordedVideo}
                          className="px-3 py-2.5 bg-red-50 hover:bg-red-100 text-red-500 rounded-xl text-xs font-semibold"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>

                  {recordVideoError && (
                    <p className="mt-2 text-xs text-red-600 bg-red-50 p-2.5 rounded-xl">{recordVideoError}</p>
                  )}
                  <p className="text-xs text-gray-400 mt-1 text-center">
                    💡 Record live inside the website walking past products — Dude will scan all of them!
                  </p>
                </div>
              )}

              {/* ── Video Upload mode ── */}
              {mediaMode === "video" && (
                <div>
                  {uploadedVideo ? (
                    <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] mb-2">
                      <video src={uploadedVideo.url} controls className="w-full h-full object-contain" />
                      <button
                        type="button"
                        onClick={clearVideo}
                        className="absolute top-2 right-2 w-7 h-7 bg-black/60 hover:bg-black text-white rounded-full flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                      <div className="absolute top-2 left-2 px-2 py-0.5 bg-black/70 text-white text-[10px] font-bold rounded">
                        {uploadedVideo.file.name} • {(uploadedVideo.file.size / 1024 / 1024).toFixed(1)}MB
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => videoFileInputRef.current?.click()}
                      className="w-full aspect-[4/3] rounded-2xl border-2 border-dashed border-gray-300 hover:border-indigo-400 flex flex-col items-center justify-center gap-2 text-gray-400 hover:text-indigo-500 bg-gray-50 transition-colors"
                    >
                      <Video className="w-8 h-8" />
                      <span className="text-sm font-semibold">Click to upload video</span>
                      <span className="text-xs">MP4, MOV, WebM — max 20MB</span>
                      <span className="text-xs text-indigo-500 font-semibold">Walk through store shelf → Dude reads all products!</span>
                    </button>
                  )}
                  {videoError && <p className="mt-2 text-xs text-red-600 bg-red-50 p-2.5 rounded-xl">{videoError}</p>}
                  <p className="text-xs text-gray-400 mt-1 text-center">
                    💡 Record a 1–10 min video of your store shelf — Dude detects every product at once!
                  </p>
                </div>
              )}
            </section>

            {/* ── Voice & Text ── */}
            <section className="bg-white rounded-3xl border border-gray-100 shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-gray-900 flex items-center gap-2">
                  <Mic className="w-5 h-5 text-rose-500" />
                  <span>2. Voice (Tamil / English)</span>
                </h2>
                {isRecording && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-600 bg-rose-50 px-2.5 py-1 rounded-full animate-pulse">
                    <span className="w-2 h-2 rounded-full bg-rose-600" />
                    REC {recordingSeconds}s
                  </span>
                )}
              </div>

              {!isRecording ? (
                <button
                  type="button"
                  onClick={startRecording}
                  className="w-full py-3.5 px-4 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <Mic className="w-5 h-5" />
                  <span>{audioUrl ? "Record Again" : "Tap to Speak (Tamil / English)"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="w-full py-3.5 px-4 bg-rose-600 hover:bg-rose-700 text-white rounded-2xl font-bold text-sm flex items-center justify-center gap-2 shadow-sm"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>Stop Recording ({recordingSeconds}s)</span>
                </button>
              )}

              {audioUrl && (
                <div className="flex items-center gap-2 bg-gray-50 p-2.5 rounded-xl border border-gray-200">
                  <audio src={audioUrl} controls className="w-full h-9" />
                  <button type="button" onClick={clearAudio} className="p-2 text-red-500 hover:bg-red-50 rounded-lg">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}

              {micError && <p className="text-xs text-amber-700 bg-amber-50 p-2.5 rounded-xl">{micError}</p>}

              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1.5">
                  Optional Note (e.g. &ldquo;Pani puri irukka?&rdquo; or &ldquo;Kristal salt 1kg ₹18&rdquo;)
                </label>
                <textarea
                  rows={2}
                  value={textPrompt}
                  onChange={(e) => setTextPrompt(e.target.value)}
                  placeholder="Type product names, prices or questions..."
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-gray-200 focus:border-indigo-500 outline-none resize-none"
                />
              </div>
            </section>

            {/* ── Analyze CTA ── */}
            {aiError && (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-2.5 text-sm text-red-700">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>{aiError}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleAnalyze}
              disabled={isAnalyzing || isRecording}
              className="w-full py-4 px-6 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 disabled:opacity-50 text-white rounded-2xl font-extrabold text-base shadow-lg shadow-indigo-200 transition-all flex items-center justify-center gap-2"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Dude is scanning all products...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-5 h-5" />
                  <span>Ask Dude — Scan All Products</span>
                  <ArrowRight className="w-5 h-5" />
                </>
              )}
            </button>
          </div>

          {/* ─── Right: Results ───────────────────────────────── */}
          <div className="lg:col-span-7">
            <section className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6">

              {mediaMode === "bulk-photos" ? (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100">
                    <div>
                      <h2 className="font-extrabold text-gray-900 text-lg flex items-center gap-2">
                        <Layers className="w-5 h-5 text-emerald-600" />
                        Bulk Photo Match &amp; Auto-Upload ({bulkItems.length})
                      </h2>
                      <p className="text-xs text-gray-500">
                        Review AI-matched products &amp; varieties, then save all photos to your store in one click.
                      </p>
                    </div>
                    {bulkItems.some((i) => (i.status === "ready" || i.status === "pending") && i.matchedProductId) && (
                      <button
                        type="button"
                        onClick={handleSaveAllBulkPhotos}
                        disabled={isBulkSaving || isBulkProcessing}
                        className="px-4 py-2.5 bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white rounded-xl font-extrabold text-xs flex items-center gap-1.5 shadow-sm shrink-0 cursor-pointer"
                      >
                        {isBulkSaving ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                        <span>Upload to Bucket &amp; Save All</span>
                      </button>
                    )}
                  </div>

                  {bulkItems.length === 0 ? (
                    <div className="py-14 text-center max-w-md mx-auto">
                      <div className="w-14 h-14 bg-emerald-50 rounded-2xl flex items-center justify-center mx-auto mb-3">
                        <ImageIcon className="w-7 h-7 text-emerald-600" />
                      </div>
                      <h3 className="text-lg font-bold text-gray-900 mb-1">No Photos Queued Yet</h3>
                      <p className="text-xs text-gray-500 leading-relaxed">
                        Select 10, 50, or 100+ photos on the left. Dude will automatically name each photo, upload it to your Supabase bucket, and match it to the right product or variety!
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1">
                      {bulkItems.map((item) => {
                        const selectedProd = products.find((p) => p.id === item.matchedProductId);
                        const hasVarieties = !!(selectedProd?.varieties && selectedProd.varieties.length > 0);
                        return (
                          <div
                            key={item.id}
                            className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row gap-3 items-start sm:items-center ${
                              item.status === "saved"
                                ? "bg-emerald-50/70 border-emerald-200"
                                : item.status === "error"
                                ? "bg-red-50/70 border-red-200"
                                : "bg-gray-50 border-gray-200"
                            }`}
                          >
                            {/* Preview */}
                            <div className="relative w-16 h-16 rounded-xl overflow-hidden bg-white border border-gray-200 shrink-0">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={item.previewDataUrl} alt={item.detectedName} className="w-full h-full object-contain p-1" />
                            </div>

                            {/* Details & Match Selectors */}
                            <div className="flex-1 min-w-0 w-full space-y-1.5">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-xs font-extrabold text-gray-900 truncate">
                                  {item.detectedName}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  {item.status === "analyzing" && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 flex items-center gap-1">
                                      <Loader2 className="w-3 h-3 animate-spin" /> Scanning...
                                    </span>
                                  )}
                                  {item.status === "uploading" && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 flex items-center gap-1">
                                      <Loader2 className="w-3 h-3 animate-spin" /> Uploading...
                                    </span>
                                  )}
                                  {item.status === "ready" && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-100 text-teal-800">
                                      Bucket Uploaded ✓
                                    </span>
                                  )}
                                  {item.status === "saved" && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                                      Saved ✓
                                    </span>
                                  )}
                                  {item.status === "error" && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700">
                                      {item.errorMsg || "Error"}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                <span className="text-[10px] font-bold text-gray-500 uppercase shrink-0">
                                  Image Name:
                                </span>
                                <input
                                  type="text"
                                  value={item.suggestedFilename}
                                  disabled={item.status === "saved" || item.status === "uploading"}
                                  onChange={(e) =>
                                    updateBulkItem(item.id, {
                                      suggestedFilename: e.target.value,
                                      uploadedUrl: "",
                                    })
                                  }
                                  placeholder="Type image name for bucket..."
                                  className="flex-1 px-2.5 py-1 bg-white border border-gray-300 rounded-lg text-xs font-mono text-gray-800 outline-none focus:border-[#008080] disabled:bg-gray-100"
                                />
                                <span className="text-[10px] text-gray-400 font-mono shrink-0">.jpg</span>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <select
                                  value={item.matchedProductId}
                                  onChange={(e) =>
                                    updateBulkItem(item.id, {
                                      matchedProductId: e.target.value,
                                      matchedVarietyId: "",
                                    })
                                  }
                                  className="px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-semibold text-gray-800 outline-none focus:border-[#008080]"
                                >
                                  <option value="">-- Select Product --</option>
                                  {products.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>

                                {hasVarieties && (
                                  <select
                                    value={item.matchedVarietyId}
                                    onChange={(e) =>
                                      updateBulkItem(item.id, { matchedVarietyId: e.target.value })
                                    }
                                    className="px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-semibold text-gray-800 outline-none focus:border-[#008080]"
                                  >
                                    <option value="">Main Product Photo</option>
                                    {selectedProd!.varieties!.map((v) => (
                                      <option key={v.id} value={v.id}>
                                        {[v.name, v.weight].filter(Boolean).join(" • ") || v.label} (₹{v.price})
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            </div>

                            {/* Actions */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              {(item.status === "ready" || item.status === "pending") && item.matchedProductId && (
                                <button
                                  type="button"
                                  onClick={() => saveSingleBulkPhoto(item)}
                                  className="px-2.5 py-1.5 bg-[#008080] hover:bg-[#006666] text-white rounded-lg text-xs font-bold cursor-pointer"
                                >
                                  Upload &amp; Save
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setBulkItems((prev) => prev.filter((i) => i.id !== item.id))}
                                className="p-1.5 text-gray-400 hover:text-red-500 rounded-lg cursor-pointer"
                                title="Remove from list"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : productEntries.length === 0 ? (
                <div className="py-16 text-center max-w-md mx-auto">
                  <div className="w-16 h-16 bg-indigo-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
                    <Sparkles className="w-8 h-8 text-indigo-600" />
                  </div>
                  <h2 className="text-xl font-bold text-gray-900 mb-2">Dude&apos;s Multi-Product Scanner</h2>
                  <p className="text-sm text-gray-500 leading-relaxed">
                    Show salt, biscuits, chips, soap — all in <strong>one photo or video</strong>. Dude detects every product and checks if it&apos;s in your store!
                  </p>
                  <div className="mt-4 text-left space-y-2 bg-indigo-50 rounded-2xl p-4 text-xs text-indigo-800">
                    <p>📸 <strong>Upload Photo:</strong> Any image with multiple products</p>
                    <p>📷 <strong>Take Photo:</strong> Live camera snap</p>
                    <p>🎥 <strong>Upload Video:</strong> Record your shelf (1–10 min), Dude reads all!</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between mb-2">
                    <h2 className="font-extrabold text-gray-900">
                      {productEntries.length} Product{productEntries.length > 1 ? "s" : ""} Detected
                      {transcript && <span className="ml-2 text-xs font-normal text-gray-400">&ldquo;{transcript}&rdquo;</span>}
                    </h2>
                    <div className="text-xs text-gray-500">
                      {productEntries.filter((e) => e._saved).length}/{productEntries.length} saved
                    </div>
                  </div>

                  {productEntries.map((entry, eIdx) => (
                    <ProductEntryCard
                      key={eIdx}
                      entry={entry}
                      eIdx={eIdx}
                      categories={categories}
                      products={products}
                      uploadingProductIdx={uploadingProductIdx}
                      uploadingVarietyKey={uploadingVarietyKey}
                      onUpdate={(patch) => updateEntry(eIdx, patch)}
                      onUpdateVariety={(vIdx, field, val) => updateEntryVariety(eIdx, vIdx, field, val)}
                      onAddVariety={() => addEntryVariety(eIdx)}
                      onRemoveVariety={(vIdx) => removeEntryVariety(eIdx, vIdx)}
                      onSave={() => handleSaveEntry(eIdx)}
                      onDiscard={() => updateEntry(eIdx, { _saved: true, _collapsed: true })}
                      onTriggerProductImg={() => triggerProductImgUpload(eIdx)}
                      onTriggerVarietyImg={(vIdx) => triggerVarietyImgUpload(eIdx, vIdx)}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      {/* Hidden file inputs */}
      <input ref={fileInputRef} type="file" accept="image/*,.avif,.webp" onChange={handleFileUpload} className="hidden" />
      <input ref={bulkFileInputRef} type="file" multiple accept="image/*,.avif,.webp" onChange={handleBulkFilesSelected} className="hidden" />
      <input ref={videoFileInputRef} type="file" accept="video/mp4,video/quicktime,video/webm,video/*" onChange={handleVideoFileUpload} className="hidden" />
      <input ref={productImgInputRef} type="file" accept="image/*,.avif,.webp" onChange={handleProductImgFile} className="hidden" />
      <input ref={varietyImgInputRef} type="file" accept="image/*,.avif,.webp" onChange={handleVarietyImgFile} className="hidden" />
    </main>
  );
}

// ─── ProductEntryCard component ──────────────────────────────────────────────

interface ProductEntryCardProps {
  entry: AiProductEntry;
  eIdx: number;
  categories: Category[];
  products: Product[];
  uploadingProductIdx: number | null;
  uploadingVarietyKey: string | null;
  onUpdate: (patch: Partial<AiProductEntry>) => void;
  onUpdateVariety: (vIdx: number, field: keyof AiDraftVariety, val: string | number | boolean) => void;
  onAddVariety: () => void;
  onRemoveVariety: (vIdx: number) => void;
  onSave: () => void;
  onDiscard: () => void;
  onTriggerProductImg: () => void;
  onTriggerVarietyImg: (vIdx: number) => void;
}

function ProductEntryCard({
  entry, eIdx, categories, products,
  uploadingProductIdx, uploadingVarietyKey,
  onUpdate, onUpdateVariety, onAddVariety, onRemoveVariety,
  onSave, onDiscard, onTriggerProductImg, onTriggerVarietyImg,
}: ProductEntryCardProps) {

  if (entry._collapsed) {
    return (
      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <div>
            <p className="text-sm font-bold text-emerald-900">{entry._formName}</p>
            <p className="text-xs text-emerald-600">{entry._saved ? "Saved to KSN Store" : "Skipped"} • {entry._formVarieties.length} varieties</p>
          </div>
        </div>
        <button type="button" onClick={() => onUpdate({ _collapsed: false })} className="text-xs text-emerald-700 font-semibold hover:underline">
          Edit
        </button>
      </div>
    );
  }

  return (
    <div className={`rounded-2xl border shadow-sm overflow-hidden ${entry._saved ? "border-emerald-200 bg-emerald-50/30" : "border-gray-200 bg-white"}`}>
      {/* Card header */}
      <div className={`px-4 py-3 flex items-center justify-between gap-2 ${entry.is_available_in_store ? "bg-emerald-600" : "bg-amber-500"}`}>
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-white font-bold text-xs shrink-0">
            {entry.is_available_in_store ? "✅ IN STORE" : "✨ NEW"}
          </span>
          <span className="text-white/90 text-xs font-semibold truncate">{entry.summary}</span>
        </div>
        <button type="button" onClick={() => onUpdate({ _collapsed: !entry._collapsed })} className="text-white/80 hover:text-white shrink-0">
          {entry._collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      </div>

      <div className="p-4 space-y-4">
        {/* Mode selector */}
        <div className="grid grid-cols-2 gap-2 p-1 bg-gray-100 rounded-xl">
          <button
            type="button"
            onClick={() => onUpdate({ _actionType: "create", _matchedProductId: "" })}
            className={`py-2 rounded-lg text-xs font-bold transition-colors ${entry._actionType === "create" ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
          >
            ➕ Create New
          </button>
          <button
            type="button"
            onClick={() => onUpdate({ _actionType: "update" })}
            className={`py-2 rounded-lg text-xs font-bold transition-colors ${entry._actionType === "update" ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
          >
            ✏️ Update Existing
          </button>
        </div>

        {entry._actionType === "update" && (
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1.5">Select Product to Update</label>
            <select
              value={entry._matchedProductId}
              onChange={(e) => {
                const pid = e.target.value;
                const existing = products.find((p) => p.id === pid);
                if (existing) {
                  onUpdate({
                    _matchedProductId: pid,
                    _formName: existing.name,
                    _formCategoryId: existing.category_id,
                    _formPrice: String(existing.price),
                    _formWeight: existing.weight || "",
                    _formDescription: existing.description || "",
                    _formOffer: existing.offer || "",
                    _formInStock: existing.is_in_stock,
                    _formImageUrl: existing.image_url || "",
                    _formVarieties: existing.varieties?.map((v) => ({
                      id: v.id, name: v.name || "", label: v.label || v.weight || v.name || "",
                      weight: v.weight || "", price: v.price, image_url: v.image_url || "",
                      is_in_stock: v.is_in_stock !== false,
                    })) || [],
                  });
                }
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm bg-white focus:border-indigo-500 outline-none font-semibold"
            >
              <option value="">-- Select existing product --</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (₹{p.price}){p.varieties?.length ? ` • ${p.varieties.length} varieties` : ""}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Product fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-gray-700 mb-1">Product Name *</label>
            <input
              type="text"
              value={entry._formName}
              onChange={(e) => onUpdate({ _formName: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm font-bold text-gray-900 focus:border-indigo-500 outline-none"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">Category *</label>
            <select
              value={entry._formCategoryId}
              onChange={(e) => onUpdate({ _formCategoryId: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white focus:border-indigo-500 outline-none"
            >
              <option value="">-- Select --</option>
              {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">Base Price (₹) *</label>
            <input
              type="number"
              min="0"
              value={entry._formPrice}
              onChange={(e) => onUpdate({ _formPrice: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm font-bold focus:border-indigo-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">Weight / Pack</label>
            <input type="text" value={entry._formWeight} onChange={(e) => onUpdate({ _formWeight: e.target.value })} placeholder="e.g. 1kg" className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-indigo-500 outline-none" />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">Offer Badge</label>
            <input type="text" value={entry._formOffer} onChange={(e) => onUpdate({ _formOffer: e.target.value })} placeholder="e.g. 10% OFF" className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-indigo-500 outline-none" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-gray-700 mb-1">Description</label>
            <textarea rows={1} value={entry._formDescription} onChange={(e) => onUpdate({ _formDescription: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-indigo-500 outline-none resize-none" />
          </div>

          {/* Product image */}
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-gray-700 mb-1">Product Image</label>
            <div className="flex items-center gap-2">
              {entry._formImageUrl && (
                <div className="w-12 h-12 rounded-lg overflow-hidden border border-gray-200 shrink-0 bg-gray-50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={entry._formImageUrl} alt="" className="w-full h-full object-cover" />
                </div>
              )}
              <input
                type="text"
                value={entry._formImageUrl}
                onChange={(e) => onUpdate({ _formImageUrl: e.target.value })}
                placeholder="Paste image URL or upload"
                className="flex-1 px-3 py-2 border border-gray-200 rounded-xl text-xs focus:border-indigo-500 outline-none"
              />
              <button
                type="button"
                onClick={onTriggerProductImg}
                disabled={uploadingProductIdx === eIdx}
                className="px-2.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-xs font-bold flex items-center gap-1 shrink-0"
              >
                {uploadingProductIdx === eIdx ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Varieties */}
        <div className="p-3 bg-gray-50 rounded-2xl border border-gray-200 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-600" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-gray-800">
                Varieties ({entry._formVarieties.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={onAddVariety}
              className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-xs font-bold flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          </div>

          {entry._formVarieties.length === 0 ? (
            <p className="text-xs text-gray-400 italic">No varieties yet. Click Add to create pack sizes.</p>
          ) : (
            <div className="space-y-2">
              {entry._formVarieties.map((v, vIdx) => (
                <div key={v.id || vIdx} className="bg-white rounded-xl border border-gray-200 p-2.5 space-y-2">
                  <div className="flex items-start gap-2">
                    {/* Variety image */}
                    <div className="shrink-0">
                      {v.image_url ? (
                        <div className="relative w-10 h-10 rounded-lg overflow-hidden border border-gray-200 bg-gray-50 group">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={v.image_url} alt="" className="w-full h-full object-cover" />
                          <button type="button" onClick={() => onUpdateVariety(vIdx, "image_url", "")} className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 bg-red-500 text-white rounded-full hidden group-hover:flex items-center justify-center">
                            <X className="w-2 h-2" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onTriggerVarietyImg(vIdx)}
                          disabled={uploadingVarietyKey === `${eIdx}-${vIdx}`}
                          className="w-10 h-10 rounded-lg border-2 border-dashed border-gray-300 hover:border-indigo-400 flex items-center justify-center text-gray-400 hover:text-indigo-500 bg-gray-50"
                        >
                          {uploadingVarietyKey === `${eIdx}-${vIdx}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </div>

                    {/* Name + Label */}
                    <div className="flex-1 grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="block text-[9px] font-bold text-gray-400 mb-0.5">Variety Name</label>
                        <input
                          type="text"
                          value={v.name || ""}
                          onChange={(e) => onUpdateVariety(vIdx, "name", e.target.value)}
                          placeholder="e.g. Kristal Salt"
                          className="w-full px-2 py-1 border border-gray-200 rounded-lg text-xs font-semibold focus:border-indigo-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-bold text-gray-400 mb-0.5">Pack Size</label>
                        <input
                          type="text"
                          value={v.label}
                          onChange={(e) => onUpdateVariety(vIdx, "label", e.target.value)}
                          placeholder="500g / 1kg"
                          className="w-full px-2 py-1 border border-gray-200 rounded-lg text-xs font-semibold focus:border-indigo-500 outline-none"
                        />
                      </div>
                    </div>

                    <button type="button" onClick={() => onRemoveVariety(vIdx)} className="p-1 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg shrink-0 mt-2">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Price + Stock + Image URL */}
                  <div className="flex items-center gap-2 pl-12">
                    <div className="w-20">
                      <label className="block text-[9px] font-bold text-gray-400 mb-0.5">Price (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={v.price}
                        onChange={(e) => onUpdateVariety(vIdx, "price", Number(e.target.value) || 0)}
                        className="w-full px-2 py-1 border border-gray-200 rounded-lg text-xs font-bold focus:border-indigo-500 outline-none"
                      />
                    </div>
                    <div className="w-20">
                      <label className="block text-[9px] font-bold text-gray-400 mb-0.5">Stock</label>
                      <button
                        type="button"
                        onClick={() => onUpdateVariety(vIdx, "is_in_stock", v.is_in_stock === false ? true : false)}
                        className={`w-full py-1 px-1.5 rounded-lg text-[10px] font-bold ${v.is_in_stock !== false ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}
                      >
                        {v.is_in_stock !== false ? "✓ In Stock" : "✕ Out"}
                      </button>
                    </div>
                    <div className="flex-1 min-w-0">
                      <label className="block text-[9px] font-bold text-gray-400 mb-0.5">Image URL</label>
                      <div className="flex gap-1">
                        <input
                          type="text"
                          value={v.image_url || ""}
                          onChange={(e) => onUpdateVariety(vIdx, "image_url", e.target.value)}
                          placeholder="Paste URL or upload ↑"
                          className="flex-1 min-w-0 px-2 py-1 border border-gray-200 rounded-lg text-[10px] focus:border-indigo-500 outline-none"
                        />
                        <button type="button" onClick={() => onTriggerVarietyImg(vIdx)} className="px-1.5 py-1 bg-gray-100 hover:bg-gray-200 rounded-lg">
                          <Upload className="w-3 h-3 text-gray-500" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Stock + actions */}
        <div className="flex items-center justify-between p-3 bg-gray-50 rounded-2xl border border-gray-200">
          <div>
            <p className="text-xs font-bold text-gray-900">Main Stock Status</p>
            <p className="text-[10px] text-gray-400">Shows on website</p>
          </div>
          <button
            type="button"
            onClick={() => onUpdate({ _formInStock: !entry._formInStock })}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold ${entry._formInStock ? "bg-emerald-600 text-white" : "bg-red-100 text-red-700"}`}
          >
            {entry._formInStock ? "✓ In Stock" : "✕ Out of Stock"}
          </button>
        </div>

        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onDiscard} className="px-4 py-3 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-xl font-bold text-xs">
            Skip
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={entry._saving}
            className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-extrabold text-sm shadow-md flex items-center justify-center gap-2"
          >
            {entry._saving ? (
              <><Loader2 className="w-4 h-4 animate-spin" /><span>Saving...</span></>
            ) : (
              <><CheckCircle2 className="w-4 h-4" /><span>{entry._actionType === "update" ? "Update Product" : "Add to KSN Store"}</span></>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
