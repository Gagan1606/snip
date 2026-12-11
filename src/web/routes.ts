import express, { Router } from "express";
import path from "node:path";

export function webRoutes(): Router {
  const router = Router();
  const publicDirectory = path.resolve("public");
  router.use("/assets", express.static(path.join(publicDirectory, "assets")));
  router.get(["/", "/signup", "/login", "/dashboard"], (_req, res) => {
    res.sendFile(path.join(publicDirectory, "index.html"));
  });
  return router;
}
