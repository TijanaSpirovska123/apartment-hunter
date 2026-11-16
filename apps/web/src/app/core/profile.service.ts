import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface Member {
  fullName: string;
  role: string;
}

export interface Profile {
  displayName: string | null;
  householdSize: number | null;
  occupation: string | null;
  netIncomeEur: number | null;
  moveInDate: string | null;
  pets: boolean;
  smoker: boolean;
  aboutText: string | null;
  messageLanguage: 'de' | 'en';
  members: (Member & { id: string })[];
}

export type ProfileFields = Omit<Profile, 'members'>;

export const DOCUMENT_KINDS = [
  { value: 'schufa', label: 'SCHUFA' },
  { value: 'income', label: 'Income proof' },
  { value: 'id', label: 'ID' },
  { value: 'self_disclosure', label: 'Self-disclosure' },
  { value: 'cv', label: 'CV' },
  { value: 'other', label: 'Other' },
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]['value'];

export interface StoredDocument {
  id: string;
  kind: DocumentKind;
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly http = inject(HttpClient);

  get(): Promise<Profile> {
    return firstValueFrom(this.http.get<Profile>('/api/profile'));
  }

  save(fields: ProfileFields): Promise<Profile> {
    return firstValueFrom(this.http.put<Profile>('/api/profile', fields));
  }

  saveMembers(members: Member[]): Promise<Profile> {
    return firstValueFrom(this.http.put<Profile>('/api/profile/members', { members }));
  }

  documents(): Promise<StoredDocument[]> {
    return firstValueFrom(this.http.get<StoredDocument[]>('/api/documents'));
  }

  upload(kind: DocumentKind, file: File): Promise<StoredDocument> {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file, file.name);
    return firstValueFrom(this.http.post<StoredDocument>('/api/documents', form));
  }

  /** The browser follows the link with the session cookie; the API answers with an attachment. */
  downloadUrl(id: string): string {
    return `/api/documents/${encodeURIComponent(id)}/download`;
  }

  remove(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/documents/${encodeURIComponent(id)}`));
  }
}
