import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth/auth.module';

/** Staff sign-in with a one-time code (§12), against an in-memory user table. */
describe('AuthService one-time code', () => {
  const PASSWORD = 'Correct#Horse9';
  let users: Record<string, any>;
  let sent: string[];
  let audit: any[];
  let auth: AuthService;
  const jwt = new JwtService({ secret: 'test-secret' });

  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => Object.values(users).find((u) => (where.id ? u.id === where.id : where.email ? u.email === where.email : u.officerId === where.officerId)) ?? null,
      update: async ({ where, data }: any) => Object.assign(users[where.id], data),
      findMany: async () => [],
    },
  };

  const make = (env: Record<string, string>) =>
    new AuthService(
      prisma,
      jwt,
      { get: (k: string) => env[k] } as any,
      { email: async (_to: string, msg: string) => void sent.push(msg) } as any,
      { log: async (e: any) => void audit.push(e) } as any,
    );

  const code = () => /code is (\d{6})/.exec(sent.at(-1)!)![1];

  beforeEach(async () => {
    sent = [];
    audit = [];
    const base = { failedLogins: 0, lockedUntil: null, active: true, extraRoles: [], region: null, organizationId: null, language: 'en', driverId: null, otpHash: null, otpExpiresAt: null, otpAttempts: 0 };
    const hash = await bcrypt.hash(PASSWORD, 4);
    users = {
      staff: { ...base, id: 'staff', email: 'officer@aa.gov.et', fullName: 'Officer', role: Role.LICENSING_OFFICER, passwordHash: hash },
      citizen: { ...base, id: 'citizen', email: 'citizen@demo.et', fullName: 'Citizen', role: Role.APPLICANT, passwordHash: hash },
    };
    auth = make({ AUTH_STAFF_OTP: 'true', JWT_SECRET: 'test-secret' });
  });

  it('is on by default only in production', () => {
    expect(make({ NODE_ENV: 'production' }).otpEnabled).toBe(true);
    expect(make({ NODE_ENV: 'development' }).otpEnabled).toBe(false);
    expect(make({ NODE_ENV: 'production', AUTH_STAFF_OTP: 'false' }).otpEnabled).toBe(false);
  });

  it('applicants get a token straight away', async () => {
    const r: any = await auth.login('citizen@demo.et', PASSWORD);
    expect(r.accessToken).toBeDefined();
    expect(sent).toHaveLength(0);
  });

  it('staff get a challenge, never a token, after the password', async () => {
    const r: any = await auth.login('officer@aa.gov.et', PASSWORD);
    expect(r.accessToken).toBeUndefined();
    expect(r.otpRequired).toBe(true);
    expect(r.sentTo).toBe('o•••@aa.gov.et');
    expect(users.staff.otpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(users.staff.otpHash).not.toContain(code());
  });

  it('the right code completes the sign-in and is single-use', async () => {
    const { challenge }: any = await auth.login('officer@aa.gov.et', PASSWORD);
    const c = code();
    const r: any = await auth.verifyOtp({ challenge, code: c });
    expect(r.accessToken).toBeDefined();
    expect(r.user.roles).toEqual([Role.LICENSING_OFFICER]);
    await expect(auth.verifyOtp({ challenge, code: c })).rejects.toThrow(/expired/);
  });

  it('a wrong code counts; five wrong codes void the code and lock the account', async () => {
    const { challenge }: any = await auth.login('officer@aa.gov.et', PASSWORD);
    const c = code();
    const wrong = c === '000000' ? '111111' : '000000';
    for (let i = 1; i < 5; i++) await expect(auth.verifyOtp({ challenge, code: wrong })).rejects.toThrow('Wrong code');
    await expect(auth.verifyOtp({ challenge, code: wrong })).rejects.toThrow(/Too many/);
    expect(users.staff.otpHash).toBeNull();
    // Wrong codes count as failed sign-ins, so the account is now locked as well.
    await expect(auth.verifyOtp({ challenge, code: c })).rejects.toThrow(/locked/);
    users.staff.lockedUntil = null;
    await expect(auth.verifyOtp({ challenge, code: c })).rejects.toThrow(/expired/);
  });

  it('an expired code is refused', async () => {
    const { challenge }: any = await auth.login('officer@aa.gov.et', PASSWORD);
    users.staff.otpExpiresAt = new Date(Date.now() - 1000);
    await expect(auth.verifyOtp({ challenge, code: code() })).rejects.toThrow(/expired/);
  });

  it('a normal access token cannot stand in for the challenge', async () => {
    await auth.login('officer@aa.gov.et', PASSWORD);
    const forged = await jwt.signAsync({ sub: 'staff', role: Role.LICENSING_OFFICER });
    await expect(auth.verifyOtp({ challenge: forged, code: code() })).rejects.toThrow(/expired/);
  });

  it('a wrong password sends no code', async () => {
    await expect(auth.login('officer@aa.gov.et', 'wrong')).rejects.toThrow('Invalid email or password');
    expect(sent).toHaveLength(0);
    expect(users.staff.failedLogins).toBe(1);
  });
});
