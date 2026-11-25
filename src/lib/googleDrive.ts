const STORAGE_KEY_DRIVE_URL = 'marathon_drive_upload_url';

export const GOOGLE_DRIVE_FOLDER_ID = '1NJoIt1k8D2eybwJYtBRFE3gANuD8eIV9';
export const GOOGLE_DRIVE_FOLDER_URL = `https://drive.google.com/drive/u/0/folders/${GOOGLE_DRIVE_FOLDER_ID}`;

// URL Web App xử lý upload ảnh (ưu tiên env nếu có, mặc định dùng endpoint đã cấu hình)
export const DEFAULT_GOOGLE_DRIVE_UPLOAD_URL =
  'https://script.google.com/macros/s/AKfycbxHqFvREogEsUgD9Wa6OAys-rTqBdfuK0aCBd-zinE8o8amSpe4jUdStAqKNBQotg_S/exec';

export function getStoredDriveUploadUrl(): string {
  const envUrl = (import.meta.env.VITE_GOOGLE_DRIVE_UPLOAD_URL as string) || '';
  let storedUrl = '';
  try {
    if (typeof window !== 'undefined') {
      storedUrl = localStorage.getItem(STORAGE_KEY_DRIVE_URL) || '';
    }
  } catch {}
  return (envUrl || DEFAULT_GOOGLE_DRIVE_UPLOAD_URL || storedUrl).trim();
}

export function saveDriveUploadUrl(url: string) {
  try {
    if (typeof window !== 'undefined') {
      const cleaned = url.trim();
      if (cleaned) localStorage.setItem(STORAGE_KEY_DRIVE_URL, cleaned);
      else localStorage.removeItem(STORAGE_KEY_DRIVE_URL);
    }
  } catch {}
}

export function isDriveUploadConfigured(): boolean {
  return Boolean(getStoredDriveUploadUrl());
}

/**
 * Tách File ID từ các dạng URL Google Drive phổ biến
 */
export function extractDriveFileId(url?: string | null): string | null {
  if (!url) return null;
  const matchPath = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (matchPath?.[1]) return matchPath[1];

  const matchQuery = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (matchQuery?.[1]) return matchQuery[1];

  const matchLh3 = url.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/);
  if (matchLh3?.[1]) return matchLh3[1];

  return null;
}

/**
 * Tạo URL thumbnail xem nhanh từ link Google Drive
 */
export function getDriveThumbnailUrl(url?: string | null, size = 400): string | null {
  if (!url) return null;
  const fileId = extractDriveFileId(url);
  if (fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w${size}`;
  }
  return url;
}

/**
 * Nén và chuẩn hóa ảnh trên trình duyệt trước khi gửi lên Google Apps Script
 */
export async function compressImageToBase64(
  file: File,
  maxDimension = 1280,
  quality = 0.82
): Promise<{ base64: string; mimeType: string }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Vui lòng chọn đúng định dạng file ảnh (JPG, PNG, WEBP...).');
  }

  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Dung lượng ảnh gốc quá lớn (tối đa 15MB). Vui lòng chọn ảnh nhẹ hơn.');
  }

  const dataUrl: string = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc file ảnh từ thiết bị.'));
    reader.readAsDataURL(file);
  });

  const img: HTMLImageElement = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('File ảnh bị lỗi hoặc trình duyệt không hỗ trợ định dạng này.'));
    image.src = dataUrl;
  });

  let { width, height } = img;
  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ xử lý nén ảnh.');
  }

  ctx.drawImage(img, 0, 0, width, height);
  const outputMime = 'image/jpeg';
  const compressedDataUrl = canvas.toDataURL(outputMime, quality);
  const base64 = compressedDataUrl.split(',')[1] || '';

  if (!base64) {
    throw new Error('Không thể chuyển đổi dữ liệu ảnh.');
  }

  return { base64, mimeType: outputMime };
}

function sanitizeFilePart(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/**
 * Upload ảnh cá nhân VĐV lên hệ thống lưu trữ
 */
export async function uploadMemberPhotoToDrive(params: {
  file: File;
  teamId: string;
  teamName: string;
  memberId: string;
  memberName: string;
  userId?: string;
}): Promise<{ fileId: string; viewUrl: string }> {
  const endpointUrl = getStoredDriveUploadUrl();
  if (!endpointUrl) {
    throw new Error('Tính năng tải ảnh hiện chưa sẵn sàng. Vui lòng thử lại sau.');
  }

  const { base64, mimeType } = await compressImageToBase64(params.file);

  const safeTeam = sanitizeFilePart(params.teamName) || 'Team';
  const safeUser = sanitizeFilePart(params.userId || params.memberId.slice(0, 8)) || 'VDV';
  const safeName = sanitizeFilePart(params.memberName) || 'Runner';
  const fileName = `${safeTeam}__${safeUser}__${safeName}_${Date.now()}.jpg`;

  const payload = {
    folderId: GOOGLE_DRIVE_FOLDER_ID,
    fileName,
    mimeType,
    base64Data: base64,
    teamId: params.teamId,
    teamName: params.teamName,
    memberId: params.memberId,
    memberName: params.memberName,
    userId: params.userId || '',
  };

  let response: Response;
  try {
    // Dùng text/plain để tránh CORS preflight OPTIONS
    response = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
      redirect: 'follow',
    });
  } catch {
    throw new Error('Không thể kết nối tới máy chủ tải ảnh. Vui lòng kiểm tra mạng và thử lại.');
  }

  const rawText = await response.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Hệ thống xử lý ảnh đang bận. Vui lòng thử lại sau ít phút.');
  }

  if (!response.ok || !parsed?.success || !parsed?.viewUrl) {
    throw new Error('Không thể tải ảnh lên vào lúc này. Vui lòng thử lại.');
  }

  return {
    fileId: String(parsed.fileId || ''),
    viewUrl: String(parsed.viewUrl),
  };
}

/**
 * Mã Google Apps Script mẫu gắn sẵn Folder ID của BTC
 */
export const GOOGLE_APPS_SCRIPT_TEMPLATE = `const DEFAULT_FOLDER_ID = '${GOOGLE_DRIVE_FOLDER_ID}';
const MAKE_PUBLIC_VIEW = true; // true: xem được thumbnail trên web & /admin; false: chỉ chủ Drive xem

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const folderId = data.folderId || DEFAULT_FOLDER_ID;
    const folder = DriveApp.getFolderById(folderId);

    const bytes = Utilities.base64Decode(data.base64Data);
    const blob = Utilities.newBlob(
      bytes,
      data.mimeType || 'image/jpeg',
      data.fileName || ('VDV_' + Date.now() + '.jpg')
    );

    const file = folder.createFile(blob);

    if (MAKE_PUBLIC_VIEW) {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    }

    const fileId = file.getId();
    const viewUrl = 'https://drive.google.com/file/d/' + fileId + '/view';

    return ContentService
      .createTextOutput(JSON.stringify({
        success: true,
        fileId: fileId,
        viewUrl: viewUrl
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({
        success: false,
        error: err.message || 'Upload failed'
      }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}`;
