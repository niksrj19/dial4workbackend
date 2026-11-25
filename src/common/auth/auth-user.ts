import { Role } from './role.enum';

/** What the JWT guard attaches to `request.user`. Kept small on purpose. */
export interface AuthUser {
  id: string;
  roles: Role[];
}

export interface AccessTokenPayload {
  sub: string;
  roles: Role[];
  typ: 'access';
}

/** Signed with JWT_REFRESH_SECRET. `fam` = login session family, `jti` = this token. */
export interface RefreshTokenPayload {
  sub: string;
  fam: string;
  jti: string;
  typ: 'refresh';
}
