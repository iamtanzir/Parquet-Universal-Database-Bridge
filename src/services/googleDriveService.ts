import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
];

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
DRIVE_SCOPES.forEach((scope) => provider.addScope(scope));

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export interface GoogleDriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export function initGoogleDriveAuth(
  onSignedIn: (user: User, token: string | null) => void,
  onSignedOut: () => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      if (cachedAccessToken) {
        onSignedIn(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onSignedOut();
      }
    } else {
      cachedAccessToken = null;
      onSignedOut();
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access token from sign-in.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export async function listGoogleDriveDatasetFiles(
  searchTerm = '',
  includeAllFiles = false
): Promise<GoogleDriveFileItem[]> {
  if (!cachedAccessToken) {
    throw new Error('Google Drive session expired. Please sign in again.');
  }

  const baseFilter = includeAllFiles
    ? "trashed = false and mimeType != 'application/vnd.google-apps.folder'"
    : "trashed = false and (name contains '.parquet' or name contains '.pq' or name contains '.csv' or name contains '.json' or name contains '.ndjson' or name contains '.tsv' or name contains '.xlsx' or name contains '.xls' or name contains '.ods' or name contains '.sqlite' or name contains '.db' or mimeType = 'application/vnd.google-apps.spreadsheet')";
  const safeSearch = searchTerm.trim().replace(/'/g, "\\'");
  const q = safeSearch ? `${baseFilter} and name contains '${safeSearch}'` : baseFilter;

  const params = new URLSearchParams({
    q,
    pageSize: '60',
    orderBy: 'modifiedTime desc',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    corpora: 'allDrives',
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)',
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${cachedAccessToken}` },
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Google Drive token expired. Please sign in again.');
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Google Drive API error (${res.status}): ${text.slice(0, 180)}`);
  }

  const data = (await res.json()) as { files?: GoogleDriveFileItem[] };
  return data.files || [];
}

export async function downloadGoogleDriveFile(
  file: GoogleDriveFileItem
): Promise<{ fileName: string; bytes: Uint8Array; isCsvExport: boolean }> {
  if (!cachedAccessToken) {
    throw new Error('Google Drive session expired. Please sign in again.');
  }

  const isSpreadsheet = file.mimeType === 'application/vnd.google-apps.spreadsheet';
  const url = isSpreadsheet
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/csv&supportsAllDrives=true`
    : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${cachedAccessToken}` },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to download "${file.name}" (${res.status}): ${text.slice(0, 160)}`);
  }

  const buf = await res.arrayBuffer();
  return {
    fileName: isSpreadsheet ? `${file.name}.csv` : file.name,
    bytes: new Uint8Array(buf),
    isCsvExport: isSpreadsheet,
  };
}

export async function uploadParquetToGoogleDrive(
  fileName: string,
  bytes: Uint8Array
): Promise<{ id: string; name: string; webViewLink?: string }> {
  if (!cachedAccessToken) {
    throw new Error('Google Drive session expired. Please sign in again.');
  }

  const safeName = fileName.endsWith('.parquet') ? fileName : `${fileName}.parquet`;
  const metadata = {
    name: safeName,
    mimeType: 'application/vnd.apache.parquet',
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  const copy = new Uint8Array(bytes);
  form.append(
    'file',
    new Blob([copy.buffer], { type: 'application/vnd.apache.parquet' })
  );

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${cachedAccessToken}` },
      body: form,
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Google Drive upload failed (${res.status}): ${text.slice(0, 180)}`);
  }

  return (await res.json()) as { id: string; name: string; webViewLink?: string };
}
