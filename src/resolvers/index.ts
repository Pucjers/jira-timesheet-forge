import Resolver from '@forge/resolver';
import { getMyself, getProjects, getUsers } from './jira';
import { getReport } from './reports';

const resolver = new Resolver();

resolver.define('getMyself', () => getMyself());
resolver.define('getProjects', () => getProjects());
resolver.define('getUsers', () => getUsers());
resolver.define('getReport', ({ payload }) => getReport(payload as any));

export const handler = resolver.getDefinitions();
