import { safeResourceUrl } from './resources.mjs?v=20261109-common-preparation';

export const taskLinkTypes = Object.freeze(['assignment', 'moodle']);
const examLinkTypes = Object.freeze(['moodle']);
export const taskLinkTypesFor = type => type === 'exam' ? examLinkTypes : taskLinkTypes;

export function validateTaskLinkUrl(value, resource) {
  if (typeof value !== 'string') return false;
  const url = value.trim();
  const knownPublic = resource?.location?.public === true && resource.location.url === url;
  const absoluteHttps = /^https:\/\/[^/]/i.test(url) && !/[\\\s\u0000-\u001f\u007f]/.test(url);
  return !url || (absoluteHttps && safeResourceUrl(url, knownPublic));
}

// Explicit task references are ordered. Local paths and private documents remain
// available as resources but do not supply an HTTPS link for the task shortcuts.
export function taskLinkResource(document, target, type) {
  if (!Array.isArray(document?.resources) || !Array.isArray(target?.resourceRefs)) return null;
  const resources = new Map(document.resources.map(resource => [resource?.id, resource]));
  for (const id of target.resourceRefs) {
    const resource = resources.get(id);
    if (resource?.type === type && resource.location?.kind === 'https' && resource.location.url
      && validateTaskLinkUrl(resource.location.url, resource)) return resource;
  }
  return null;
}

export function taskLinkValues(document, target) {
  return Object.fromEntries(taskLinkTypes.map(type => [type, taskLinkResource(document, target, type)?.location.url.trim() ?? '']));
}

export function taskLinkLabel(type, url) {
  if (type === 'assignment') return 'Abrir enunciado';
  try {
    const destination = new URL(url);
    if (destination.pathname.endsWith('/mod/assign/view.php') && destination.searchParams.get('action') === 'grading') return 'Corregir en Aula Virtual';
  } catch { /* The default label remains suitable for a missing destination. */ }
  return 'Abrir en Aula Virtual';
}
