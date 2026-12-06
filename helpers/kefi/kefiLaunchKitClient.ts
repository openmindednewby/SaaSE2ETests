import axios, { type AxiosInstance } from 'axios';

import { sharedHttpsAgent } from '../http-agent.js';
import { getKefiUrls } from './kefiUrls.js';

const HTTP_TIMEOUT_MS = 30_000;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_ACCEPTED = 202;
const HTTP_NO_CONTENT = 204;

export interface LaunchKitStep {
  key: string;
  status: 'Done' | 'ToDo' | 'Disabled';
  progress: { done: number; total: number } | null;
  dueOnUtc: string | null;
  reason: string | null;
}

export interface LaunchKit {
  steps: LaunchKitStep[];
  doneCount: number;
  totalCount: number;
  hidden: boolean;
}

export interface SocialKitFormat {
  format: string;
  width: number;
  height: number;
  replacementUrl: string | null;
}

export interface SocialKit {
  photos: string[];
  formats: SocialKitFormat[];
}

export interface PromoterLinkRow {
  source: string;
  memberExternalId: string;
  name: string;
  hasPhone: boolean;
  hasEmail: boolean;
  linkUrl: string | null;
  ledgerUrl: string | null;
  lastSentAtUtc: string | null;
  lastChannel: string | null;
  message: string;
}

export interface ArrangedPromoterInput {
  name: string;
  role: 'teacher' | 'ambassador';
  phone?: string;
  email?: string;
}

export interface ArrangedPromoter {
  externalId: string;
  name: string;
}

export interface DraftSocialLink {
  id: string;
  url: string;
  visible?: boolean | null;
}

export interface PublishAttempt {
  jobName: string;
  status: string;
}

export class KefiLaunchKitServerClient {
  private readonly http: AxiosInstance;

  constructor(bearer: string, private readonly eventExternalId: string) {
    this.http = axios.create({
      baseURL: getKefiUrls().apiUrl,
      timeout: HTTP_TIMEOUT_MS,
      httpsAgent: sharedHttpsAgent,
      validateStatus: () => true,
      headers: { Authorization: `Bearer ${bearer}` },
    });
  }

  async kit(): Promise<LaunchKit> {
    return this.getOk<LaunchKit>(this.kitPath(''));
  }

  async socialKit(): Promise<SocialKit> {
    return this.getOk<SocialKit>(this.kitPath('/social-images'));
  }

  async promoterLinks(): Promise<PromoterLinkRow[]> {
    return this.getOk<PromoterLinkRow[]>(this.kitPath('/promoter-links'));
  }

  async stepProgress(key: string): Promise<{ done: number; total: number }> {
    const step = (await this.kit()).steps.find((s) => s.key === key);
    if (step?.progress == null) throw new Error(`[launchKit] step ${key} has no progress`);
    return step.progress;
  }

  async saveSocialProfiles(facebookPageUrl: string, instagramHandle: string): Promise<void> {
    const resp = await this.http.put(this.kitPath('/social-profiles'), { facebookPageUrl, instagramHandle });
    this.expectStatus(resp.status, HTTP_NO_CONTENT, 'PUT social-profiles', resp.data);
  }

  async setVisibility(facebookVisible: boolean, instagramVisible: boolean): Promise<void> {
    const resp = await this.http.put(this.kitPath('/social-profiles/visibility'), { facebookVisible, instagramVisible });
    this.expectStatus(resp.status, HTTP_NO_CONTENT, 'PUT social-profiles/visibility', resp.data);
  }

  async markWhatsAppSent(memberExternalId: string): Promise<void> {
    const resp = await this.http.post(`${this.eventPath()}/message-sends/mark-sent`, {
      recipientType: 'RosterMember',
      recipientId: memberExternalId,
      channel: 'WhatsApp',
      purpose: 'LaunchKitLink',
    });
    if (resp.status !== HTTP_OK && resp.status !== HTTP_CREATED && resp.status !== HTTP_NO_CONTENT) {
      throw new Error(`[launchKit] mark-sent got ${resp.status}: ${JSON.stringify(resp.data)}`);
    }
  }

  async ensurePersonalLink(memberExternalId: string): Promise<void> {
    const row = (await this.promoterLinks()).find((r) => r.memberExternalId === memberExternalId);
    if (row === undefined) throw new Error(`[launchKit] no promoter-links row for ${memberExternalId}`);
    const resp = await this.http.post(`${this.eventPath()}/roster/${encodeURIComponent(row.source)}/${encodeURIComponent(memberExternalId)}/personal-link`, {});
    if (resp.status !== HTTP_OK && resp.status !== HTTP_CREATED) {
      throw new Error(`[launchKit] ensure personal link got ${resp.status}: ${JSON.stringify(resp.data)}`);
    }
  }

  async createPromoter(input: ArrangedPromoterInput): Promise<ArrangedPromoter> {
    const resp = await this.http.post<ArrangedPromoter>(`${this.eventPath()}/promoters`, { ...input, headcount: 1, isActive: true });
    this.expectStatus(resp.status, HTTP_CREATED, 'POST promoters', resp.data);
    return { externalId: resp.data.externalId, name: input.name };
  }

  async deletePromoter(promoterExternalId: string): Promise<number> {
    const resp = await this.http.delete(`${this.eventPath()}/promoters/${encodeURIComponent(promoterExternalId)}`);
    return resp.status;
  }

  async draftSocialLinks(): Promise<DraftSocialLink[]> {
    const draft = await this.getOk<{ landing?: { socialLinks?: DraftSocialLink[] } | null }>(this.landingPath(''));
    return draft.landing?.socialLinks ?? [];
  }

  async publishEvent(): Promise<PublishAttempt> {
    const resp = await this.http.post<PublishAttempt>(this.landingPath('/publish'));
    this.expectStatus(resp.status, HTTP_ACCEPTED, 'POST landing-config/publish', resp.data);
    return resp.data;
  }

  async latestPublishAttempt(): Promise<PublishAttempt> {
    return this.getOk<PublishAttempt>('/api/v1/admin/landing-config/publish/latest');
  }

  private eventPath(): string {
    return `/api/v1/organizer/events/${encodeURIComponent(this.eventExternalId)}`;
  }

  private landingPath(suffix: string): string {
    return `/api/v1/admin/events/${encodeURIComponent(this.eventExternalId)}/landing-config${suffix}`;
  }

  private kitPath(suffix: string): string {
    return `${this.eventPath()}/launch-kit${suffix}`;
  }

  private async getOk<T>(path: string): Promise<T> {
    const resp = await this.http.get<T>(path);
    this.expectStatus(resp.status, HTTP_OK, `GET ${path}`, resp.data);
    return resp.data;
  }

  private expectStatus(actual: number, expected: number, what: string, data: unknown): void {
    if (actual !== expected) {
      throw new Error(`[launchKit] ${what} expected ${expected}, got ${actual}: ${JSON.stringify(data)}`);
    }
  }
}
