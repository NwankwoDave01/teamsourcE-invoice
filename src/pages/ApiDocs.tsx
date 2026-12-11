import { useEffect } from "react";

export default function ApiDocs() {
  useEffect(() => {
    // Load the static ReDoc document instead of staying inside React Router.
    window.location.replace("/api-docs/index.html");
  }, []);

  return null;
}
