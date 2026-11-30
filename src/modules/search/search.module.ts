import { Module } from '@nestjs/common';
import { AgreementsModule } from '../agreements/agreements.module';
import { CatalogModule } from '../catalog/catalog.module';
import { LocationsModule } from '../locations/locations.module';
import { PaymentsModule } from '../payments/payments.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { UsersModule } from '../users/users.module';
import { WorkersModule } from '../workers/workers.module';
import { SearchIndexer } from './search-indexer.service';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

/** Owns the worker_search table: writes it (indexer) and reads it (search). */
@Module({
  imports: [WorkersModule, ReviewsModule, UsersModule, AgreementsModule, CatalogModule, LocationsModule, PaymentsModule],
  controllers: [SearchController],
  providers: [SearchService, SearchIndexer],
  exports: [SearchIndexer],
})
export class SearchModule {}
