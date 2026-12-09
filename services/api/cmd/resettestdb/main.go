// Command resettestdb drops and recreates the local ecocycle_test database so `go test ./...` starts clean.
// Test packages share that database and pick spots and windows that rows from earlier runs can crowd, so
// run it before the suite: go run ./cmd/resettestdb && go test ./...
// It only ever touches a database named ecocycle_test.
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
)

const name = "ecocycle_test"

func main() {
	admin := os.Getenv("TEST_ADMIN_DATABASE_URL")
	if admin == "" {
		admin = "postgres://localhost:5432/postgres?sslmode=disable"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, admin)
	if err != nil {
		fmt.Fprintln(os.Stderr, "ต่อฐานข้อมูลไม่ได้:", err)
		os.Exit(1)
	}
	defer conn.Close(ctx)
	for _, q := range []string{"DROP DATABASE IF EXISTS " + name + " WITH (FORCE)", "CREATE DATABASE " + name} {
		if _, err := conn.Exec(ctx, q); err != nil {
			fmt.Fprintln(os.Stderr, "รีเซ็ตฐานข้อมูลทดสอบไม่ได้:", err)
			os.Exit(1)
		}
	}
	fmt.Println("reset", name)
}
