import type { WsTopic, WsTopicMessage } from '@factory/shared';

/** The part of a WebSocket the hub needs. */
export interface Subscriber {
  send(data: string): void;
}

/** Routes live messages to the WebSocket clients subscribed to a topic (`update:<id>`, `project:<id>`, `chat:<id>`). */
export class TopicHub {
  private readonly topics = new Map<WsTopic, Set<Subscriber>>();

  subscribe(topic: WsTopic, subscriber: Subscriber): void {
    let subscribers = this.topics.get(topic);
    if (!subscribers) {
      subscribers = new Set();
      this.topics.set(topic, subscribers);
    }
    subscribers.add(subscriber);
  }

  unsubscribe(topic: WsTopic, subscriber: Subscriber): void {
    const subscribers = this.topics.get(topic);
    if (!subscribers) return;
    subscribers.delete(subscriber);
    if (subscribers.size === 0) this.topics.delete(topic);
  }

  /** Removes a closed connection from every topic. */
  drop(subscriber: Subscriber): void {
    for (const topic of [...this.topics.keys()]) this.unsubscribe(topic, subscriber);
  }

  publish(message: WsTopicMessage): void {
    const subscribers = this.topics.get(message.topic);
    if (!subscribers) return;
    const data = JSON.stringify(message);
    for (const subscriber of subscribers) {
      try {
        subscriber.send(data);
      } catch {
        // A broken socket is dropped when it closes; one bad client must not stop the others.
      }
    }
  }
}

export const updateTopic = (updateId: number): WsTopic => `update:${updateId}`;
export const chatTopic = (chatId: number): WsTopic => `chat:${chatId}`;
export const projectTopic = (projectId: number): WsTopic => `project:${projectId}`;
