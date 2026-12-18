package main

import (
	"AssetValidationV2/validate"
	"bytes"
	"crypto/subtle"
	"io"
	"log"
	"os"
	"strconv"

	"github.com/gofiber/fiber/v2"
	fiberrecover "github.com/gofiber/fiber/v2/middleware/recover"
)

// Retro Economy: Redux asset validation service.
//
// Configuration (environment variables):
//   AVS_AUTHORIZATION  required. Shared secret, must equal "AssetValidation:Authorization" in the website's
//                      appsettings.json (sent in the "robloxAuthorization" header). At least 32 characters.
//   AVS_LISTEN         address to listen on. Defaults to 127.0.0.1:4300 (localhost only).
//   AVS_MAX_BODY_MB    largest accepted upload in megabytes. Defaults to 100.

type ValidationResponse struct {
	IsValid bool `json:"isValid"`
}

// Parsing untrusted files is CPU/memory heavy, so only a couple run at once. A buffered channel is a simple
// counting semaphore (the previous counter allowed limit+1 concurrent validations).
const asyncValidationLimit = 2

var validationSlots = make(chan struct{}, asyncValidationLimit)

func getEnv(name string, fallback string) string {
	if v, ok := os.LookupEnv(name); ok && v != "" {
		return v
	}
	return fallback
}

// safeValidate runs a validator and treats any panic inside the parser as "invalid" rather than letting a
// malicious file crash the service.
func safeValidate(validator func(io.Reader) bool, body []byte) (ok bool) {
	defer func() {
		if r := recover(); r != nil {
			log.Println("validator panicked, rejecting file:", r)
			ok = false
		}
	}()
	return validator(bytes.NewReader(body))
}

func main() {
	authorization := os.Getenv("AVS_AUTHORIZATION")
	if len(authorization) < 32 {
		log.Fatal("AVS_AUTHORIZATION must be set to a shared secret of at least 32 characters")
	}
	maxBodyMb, err := strconv.Atoi(getEnv("AVS_MAX_BODY_MB", "100"))
	if err != nil || maxBodyMb <= 0 {
		log.Fatal("AVS_MAX_BODY_MB must be a positive integer")
	}
	listen := getEnv("AVS_LISTEN", "127.0.0.1:4300")

	app := fiber.New(fiber.Config{
		BodyLimit: maxBodyMb * 1024 * 1024,
	})
	app.Use(fiberrecover.New())

	app.Get("/", func(c *fiber.Ctx) error {
		return c.SendString("AssetValidationServiceV2 OK")
	})

	api := app.Group("/api/v1", func(c *fiber.Ctx) error {
		provided := c.Get("robloxAuthorization")
		if subtle.ConstantTimeCompare([]byte(provided), []byte(authorization)) != 1 {
			return c.SendStatus(fiber.StatusUnauthorized)
		}
		return c.Next()
	})

	validateHandler := func(kind string, validator func(io.Reader) bool) fiber.Handler {
		return func(c *fiber.Ctx) error {
			validationSlots <- struct{}{}
			defer func() { <-validationSlots }()

			body := c.Body()
			log.Println("validating", kind, "with size=", len(body))
			return c.Status(200).JSON(ValidationResponse{
				IsValid: safeValidate(validator, body),
			})
		}
	}

	api.Post("/validate-place", validateHandler("place", validate.IsGameValid))
	api.Post("/validate-item", validateHandler("item", validate.IsItemValid))

	log.Println("listening on", listen)
	log.Fatal(app.Listen(listen))
}
