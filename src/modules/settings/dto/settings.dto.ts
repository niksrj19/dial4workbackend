import { IsDefined } from 'class-validator';

export class UpdateSettingDto {
  /** JSON value; type is checked against the settings registry. */
  @IsDefined()
  value: unknown;
}
