// SPDX-License-Identifier: AGPL-3.0-only
// Forwards every request on semaforolaredo.pages.dev to the citysignal Worker (service binding APP).
export default {
  fetch(request, env) {
    return env.APP.fetch(request);
  },
};
