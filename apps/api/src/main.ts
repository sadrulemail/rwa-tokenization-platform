import "reflect-metadata";

import { Logger, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import helmet from "helmet";

import { AppModule } from "./app.module";
import { APP_CONFIG, type AppConfig } from "./config";
import { VERSION } from "./version";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const config = app.get<AppConfig>(APP_CONFIG);

  app.use(helmet());
  app.enableCors({
    origin: config.webOrigin,
    credentials: false,
    maxAge: 600,
    exposedHeaders: ["Content-Disposition"],
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableShutdownHooks();

  if (config.apiDocs) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle("RWA Tokenization Platform API")
        .setDescription(
          "Wallet sign-in, investor onboarding and KYC review, investor register, account statements, " +
            "CSV reports, audit trail and market read models. Sign in with GET /auth/nonce and " +
            "POST /auth/verify, then send the token as a bearer header. Amounts are integer strings in token " +
            "units (taka with 6 decimals, shares 18) unless a report says otherwise. Days and months are in " +
            "Dhaka time (UTC+06:00).",
        )
        .setVersion(VERSION)
        .addBearerAuth()
        .build(),
    );
    // Every route needs the bearer token unless it is public; Swagger UI sends it once authorised.
    document.security = [{ bearer: [] }];
    SwaggerModule.setup("docs", app, document, { jsonDocumentUrl: "docs/openapi.json" });
  }

  await app.listen(config.port);
  Logger.log(`API ${VERSION} listening on http://localhost:${config.port}`, "Bootstrap");
  if (config.apiDocs) Logger.log(`API reference on http://localhost:${config.port}/docs`, "Bootstrap");
}

void bootstrap();
