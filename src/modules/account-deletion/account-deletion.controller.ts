import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Equals } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/auth/decorators';
import { AccountDeletionService } from './account-deletion.service';

export class DeleteMyAccountDto {
  /** Must be exactly "DELETE", so an accidental call can't remove an account. */
  @Equals('DELETE')
  confirm!: string;
}

@ApiTags('Me')
@ApiBearerAuth()
@Controller('me')
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  /** Deletes the signed-in person's own account. Works only on their own account: the id comes from the token. */
  @Post('delete-account')
  @HttpCode(200)
  deleteMyAccount(@CurrentUser() user: AuthUser, @Body() _dto: DeleteMyAccountDto) {
    return this.deletion.deleteOwnAccount(user.id);
  }
}
