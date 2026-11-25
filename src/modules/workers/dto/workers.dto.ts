import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { ExperienceBand } from '../entities/worker.entities';

export const EXPERIENCE_BANDS: ExperienceBand[] = ['lt1', '1-3', '3-5', '5-10', '10+'];

/** Onboarding steps 3 and 4 (experience, work area). All fields optional so steps can save separately. */
export class UpdateWorkerProfileDto {
  @IsOptional()
  @IsIn(EXPERIENCE_BANDS)
  experienceBand?: ExperienceBand;

  @IsOptional()
  @IsInt()
  areaId?: number;

  @IsOptional()
  @IsIn([5, 10, 20, 50])
  travelRadiusKm?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  bio?: string;
}

export class SetSkillsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(1_000_000, { each: true })
  skillIds: number[];
}

export class SetAvailabilityDto {
  @IsBoolean()
  isAvailable: boolean;
}
