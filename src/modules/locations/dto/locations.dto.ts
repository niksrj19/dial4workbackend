import { IsInt, IsNumber, IsOptional, IsString, Length, Max, Min } from 'class-validator';

export class CreateStateDto {
  @IsString()
  @Length(2, 8)
  code: string;

  @IsString()
  @Length(2, 80)
  nameEn: string;

  @IsString()
  @Length(2, 80)
  nameHi: string;
}

export class CreateCityDto {
  @IsInt()
  stateId: number;

  @IsString()
  @Length(2, 80)
  nameEn: string;

  @IsString()
  @Length(2, 80)
  nameHi: string;
}

export class CreateAreaDto {
  @IsInt()
  cityId: number;

  @IsString()
  @Length(2, 120)
  nameEn: string;

  @IsString()
  @Length(2, 120)
  nameHi: string;

  @IsOptional()
  @IsNumber()
  @Min(6)
  @Max(38)
  lat?: number;

  @IsOptional()
  @IsNumber()
  @Min(68)
  @Max(98)
  lng?: number;
}
