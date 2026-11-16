import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service.js';

export interface ProfileDto {
  displayName: string | null;
  householdSize: number | null;
  occupation: string | null;
  netIncomeEur: number | null;
  /** YYYY-MM-DD */
  moveInDate: string | null;
  pets: boolean;
  smoker: boolean;
  aboutText: string | null;
  messageLanguage: string;
  members: MemberDto[];
}

export interface MemberDto {
  id: string;
  fullName: string;
  role: string;
}

export type ProfileUpdate = Omit<ProfileDto, 'members'>;

@Injectable()
export class ProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every user has exactly one profile; it is created empty on first access. */
  async profileId(userId: string): Promise<string> {
    const profile = await this.prisma.db.applicantProfile.upsert({
      where: { userId },
      update: {},
      create: { userId },
      select: { id: true },
    });
    return profile.id;
  }

  async get(userId: string): Promise<ProfileDto> {
    await this.profileId(userId);
    return this.read(userId);
  }

  async update(userId: string, data: ProfileUpdate): Promise<ProfileDto> {
    const fields = { ...data, moveInDate: data.moveInDate ? new Date(`${data.moveInDate}T00:00:00Z`) : null };
    await this.prisma.db.applicantProfile.upsert({
      where: { userId },
      update: fields,
      create: { userId, ...fields },
    });
    return this.read(userId);
  }

  async replaceMembers(userId: string, members: Omit<MemberDto, 'id'>[]): Promise<ProfileDto> {
    const profileId = await this.profileId(userId);
    await this.prisma.db.$transaction([
      this.prisma.db.applicantMember.deleteMany({ where: { profileId } }),
      this.prisma.db.applicantMember.createMany({ data: members.map((m) => ({ ...m, profileId })) }),
    ]);
    return this.read(userId);
  }

  private async read(userId: string): Promise<ProfileDto> {
    const p = await this.prisma.db.applicantProfile.findUniqueOrThrow({
      where: { userId },
      include: { members: { orderBy: { fullName: 'asc' } } },
    });
    return {
      displayName: p.displayName,
      householdSize: p.householdSize,
      occupation: p.occupation,
      netIncomeEur: p.netIncomeEur,
      moveInDate: p.moveInDate ? p.moveInDate.toISOString().slice(0, 10) : null,
      pets: p.pets,
      smoker: p.smoker,
      aboutText: p.aboutText,
      messageLanguage: p.messageLanguage,
      members: p.members.map(({ id, fullName, role }) => ({ id, fullName, role })),
    };
  }
}
